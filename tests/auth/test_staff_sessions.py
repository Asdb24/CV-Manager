"""Password reset, the session list and revoke, and display names (0062) on a real database:
an administrator resets another account's password and every session of it ends, the reset
obeys the policy and the revision and is applied once, nobody resets their own password, a
recruiter can do none of it, the session list holds no address or device, every ending of a
session records why, and display names are normalised, checked and kept across updates."""

from __future__ import annotations

import hashlib
import time
import unicodedata
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from conftest import AuthWorkspace, make_workspace
from cv_api.authentication import Passwords
from psycopg.types.json import Jsonb
from test_application_migration import migrate, migration_revision
from test_screening import acl_snapshot

HEAD = "0075_latest_reading_facts"
PREDECESSOR = "0061_staff_chat"
USERS = "/staff/v1/users"
UNREAD = "/staff/v1/support/unread"
LIVE_PATHS = ("/auth/v1/session", "/staff/v1/access", UNREAD)
SESSION_KEYS = {
    "session_id",
    "created_at",
    "expires_at",
    "state",
    "ended_at",
    "end_reason",
    "current",
}
ENTRYPOINTS = ("staff_password_reset_v1", "staff_sessions_revoke_v1", "staff_sessions_v1")
REPLACED = (
    "auth_current()",
    "auth_staff_record(uuid)",
    "auth_staff_write(text,uuid,cv.digest,jsonb)",
    "auth_revoke(uuid)",
    "auth_logout()",
    "auth_login_finish_v2(uuid,uuid,text,cv.digest,boolean)",
)
FAKE_HASH = "$argon2id$v=19$m=65536,t=3,p=4$c3ludGhldGlj$c3ludGhldGlj"


@dataclass(repr=False)
class Who:
    token: str = field(repr=False)
    user: str
    session: str
    identity: dict[str, Any]

    def headers(self, key: str | None = None) -> dict[str, str]:
        return {"Authorization": "Bearer " + self.token, "Idempotency-Key": key or str(uuid4())}


def checked(response: Any, status: int = 200) -> Any:
    assert response.status_code == status, (response.status_code, response.text)
    return response.json()


def refusal(response: Any, status: int, code: str) -> None:
    assert checked(response, status)["code"] == code


def sign_in(
    w: AuthWorkspace, login: str = "synthetic-admin", password: str | None = None, **extra: Any
) -> Who:
    response = w.client.post(
        "/auth/v1/login",
        json={
            "instance_id": w.instance_id,
            "login_name": login,
            "password": password or w.password,
            **extra,
        },
    )
    body = checked(response)
    identity = body["identity"]
    return Who(body["token"], identity["user_id"], identity["session_id"], identity)


def start(w: AuthWorkspace) -> Who:
    w.bootstrap()
    return sign_in(w)


def create(
    w: AuthWorkspace, admin: Who, login: str, role: str = "recruiter", **extra: Any
) -> dict[str, Any]:
    record: dict[str, Any] = checked(
        w.client.post(
            USERS,
            headers=admin.headers(),
            json={"login_name": login, "password": w.password, "role": role, **extra},
        )
    )
    return record


def alive(w: AuthWorkspace, who: Who) -> bool:
    statuses = {w.client.get(path, headers=who.headers()).status_code for path in LIVE_PATHS}
    assert statuses in ({200}, {401}), statuses
    return statuses == {200}


def restricted_alive(w: AuthWorkspace, who: Who) -> bool:
    """Session is open after an admin reset: /auth/v1/session works while staff routes require
    a password change (403 PASSWORD_CHANGE_REQUIRED)."""
    session_response = w.client.get("/auth/v1/session", headers=who.headers())
    if session_response.status_code != 200:
        assert session_response.status_code == 401, session_response.text
        return False
    assert session_response.json()["password_change_required"] is True
    for path in ("/staff/v1/access", UNREAD):
        refusal(w.client.get(path, headers=who.headers()), 403, "PASSWORD_CHANGE_REQUIRED")
    return True


def change_password(
    w: AuthWorkspace, who: Who, current_password: str, next_password: str, key: str | None = None
) -> Any:
    return w.client.post(
        "/auth/v1/password",
        headers=who.headers(key),
        json={"current_password": current_password, "new_password": next_password},
    )


def reset(
    w: AuthWorkspace, admin: Who, user: str, password: str, revision: int, key: str | None = None
) -> Any:
    return w.client.post(
        f"{USERS}/{user}/password",
        headers=admin.headers(key),
        json={"password": password, "expected_revision": revision},
    )


def sessions(w: AuthWorkspace, admin: Who, user: str) -> Any:
    return w.client.get(f"{USERS}/{user}/sessions", headers=admin.headers())


def revoke_all(w: AuthWorkspace, admin: Who, user: str, key: str | None = None) -> Any:
    return w.client.post(f"{USERS}/{user}/sessions/revoke", headers=admin.headers(key))


def reasons(w: AuthWorkspace, *who: Who) -> list[str | None]:
    with w.connect() as db:
        rows = db.execute(
            "SELECT id,end_reason FROM cv.staff_session WHERE id=ANY(%s)",
            ([UUID(x.session) for x in who],),
        ).fetchall()
    found = {str(row[0]): row[1] for row in rows}
    return [found[x.session] for x in who]


def audit(w: AuthWorkspace, action: str) -> list[tuple[str, str]]:
    with w.connect() as db:
        rows = db.execute(
            "SELECT actor_id,record_id FROM cv.auth_audit WHERE action=%s ORDER BY created_at",
            (action,),
        ).fetchall()
    return [(str(a), str(b)) for a, b in rows]


def snapshot(w: AuthWorkspace) -> tuple[Any, ...]:
    with w.connect() as db:
        return (
            db.execute(
                "SELECT id,credential_hash,display_name,active FROM cv.staff_user ORDER BY id"
            ).fetchall(),
            db.execute(
                "SELECT user_id,role,active,revision FROM cv.membership ORDER BY 1"
            ).fetchall(),
            db.execute(
                "SELECT id,revoked_at,end_reason FROM cv.staff_session ORDER BY id"
            ).fetchall(),
            db.execute("SELECT count(*) FROM cv.auth_command").fetchone(),
            db.execute(
                "SELECT count(*) FROM cv.auth_audit WHERE action NOT IN ('login','logout')"
            ).fetchone(),
        )


def stored_hash(w: AuthWorkspace, login: str) -> str:
    with w.connect() as db:
        row = db.execute(
            "SELECT credential_hash FROM cv.staff_user WHERE login_name=%s", (login,)
        ).fetchone()
    assert row is not None
    return str(row[0])


def bound(w: AuthWorkspace, who: Who) -> psycopg.Connection[Any]:
    db = w.connect("cv_runtime")
    db.execute("SELECT cv.auth_bind(%s,%s)", (w.instance_id, who.token))
    return db


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def new_password() -> str:
    return "SYNTHETIC reset password " + uuid4().hex


def test_an_admin_resets_a_password_and_every_session_of_that_person_ends(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    record = create(w, admin, "synthetic-reset")
    first, second = sign_in(w, "synthetic-reset"), sign_in(w, "synthetic-reset")
    before = stored_hash(w, "synthetic-reset")
    password = new_password()

    response = reset(w, admin, record["user_id"], password, record["revision"])
    assert checked(response) == {**record, "revision": record["revision"] + 1}
    assert password not in response.text and "argon2" not in response.text
    # Both sessions end for every call: the session, the permissions and a business read.
    assert not alive(w, first) and not alive(w, second)
    assert reasons(w, first, second) == ["password_reset", "password_reset"]
    assert alive(w, admin)
    refusal(
        w.client.post(
            "/auth/v1/login",
            json={
                "instance_id": w.instance_id,
                "login_name": "synthetic-reset",
                "password": w.password,
            },
        ),
        401,
        "AUTH_DENIED",
    )
    signed = sign_in(w, "synthetic-reset", password)
    assert signed.identity["password_change_required"] is True
    assert restricted_alive(w, signed)
    assert audit(w, "staff-password-reset") == [(admin.user, record["user_id"])]
    with w.connect() as db:
        texts = db.execute(
            "SELECT to_jsonb(c)::text FROM cv.auth_command c UNION ALL "
            "SELECT to_jsonb(a)::text FROM cv.auth_audit a"
        ).fetchall()
    assert texts and not any(password in row[0] or "argon2" in row[0] for row in texts)
    # The same Argon2id parameters as an account made by creation, with a new salt.
    after = stored_hash(w, "synthetic-reset")
    assert after != before and after.startswith("$argon2id$v=19$")
    assert after.split("$")[:4] == before.split("$")[:4]
    # Changing the temporary password unlocks every staff route immediately.
    checked(change_password(w, signed, password, new_password()))
    assert alive(w, signed)


def test_the_reset_obeys_the_policy_and_the_revision(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    record = create(w, admin, "synthetic-policy")
    target = sign_in(w, "synthetic-policy")
    foreign_tenant, foreign = uuid4(), uuid4()
    with w.connect() as db:
        db.execute(
            "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,%s)",
            (foreign_tenant, "synthetic-foreign-" + uuid4().hex, "SYNTHETIC foreign agency"),
        )
        db.execute(
            "INSERT INTO cv.staff_user(tenant_id,id,login_name,credential_hash,active) "
            "VALUES(%s,%s,'synthetic-foreign',%s,true)",
            (foreign_tenant, foreign, FAKE_HASH),
        )
        db.execute(
            "INSERT INTO cv.membership VALUES(%s,%s,'recruiter',true,1)", (foreign_tenant, foreign)
        )
    before = snapshot(w)
    for password in ("short", "x" * 129, "SYNTHETIC long password\x07 with a bell"):
        refusal(reset(w, admin, record["user_id"], password, 1), 422, "PASSWORD_POLICY")
    refusal(reset(w, admin, record["user_id"], new_password(), 2), 409, "REVISION_CONFLICT")
    for user in (str(uuid4()), str(foreign)):
        refusal(reset(w, admin, user, new_password(), 1), 404, "STAFF_NOT_FOUND")
        refusal(sessions(w, admin, user), 404, "STAFF_NOT_FOUND")
        refusal(revoke_all(w, admin, user), 404, "STAFF_NOT_FOUND")
    assert snapshot(w) == before
    assert alive(w, target) and alive(w, admin)


def test_an_admin_cannot_reset_their_own_password(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    before = snapshot(w)
    refusal(reset(w, admin, admin.user, new_password(), 1), 403, "STAFF_SELF_ACCESS_DENIED")
    refusal(revoke_all(w, admin, admin.user), 403, "STAFF_SELF_ACCESS_DENIED")
    assert alive(w, admin)
    assert snapshot(w) == before
    # The database refuses on its own, whatever the API decided.
    for call, arguments in (
        ("SELECT cv.staff_password_reset_v1(%s,%s,%s,1,%s)", (digest("self"), FAKE_HASH)),
        ("SELECT cv.staff_sessions_revoke_v1(%s,%s,%s)", (digest("self"),)),
    ):
        with pytest.raises(psycopg.Error) as refused:
            with bound(w, admin) as db:
                db.execute(call, (admin.user, uuid4(), *arguments))
        assert refused.value.sqlstate == "P1983"
    assert snapshot(w) == before


def test_a_resent_reset_is_applied_once(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    record = create(w, admin, "synthetic-resend")
    key, password = str(uuid4()), new_password()
    first = checked(reset(w, admin, record["user_id"], password, record["revision"], key))
    later = sign_in(w, "synthetic-resend", password)
    again = checked(reset(w, admin, record["user_id"], password, record["revision"], key))
    assert again == first and first["revision"] == record["revision"] + 1
    # A session opened after the first call is not ended by the resend.
    assert later.identity["password_change_required"] is True
    assert restricted_alive(w, later)
    assert len(audit(w, "staff-password-reset")) == 1
    refusal(
        reset(w, admin, record["user_id"], new_password(), record["revision"], key),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    again_signed = sign_in(w, "synthetic-resend", password)
    assert again_signed.identity["password_change_required"] is True
    assert restricted_alive(w, again_signed)


def test_a_recruiter_cannot_list_revoke_or_reset(
    workspace: AuthWorkspace, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = workspace
    admin = start(w)
    create(w, admin, "synthetic-recruiter")
    other = create(w, admin, "synthetic-other")
    recruiter = sign_in(w, "synthetic-recruiter")
    hashed: list[int] = []
    original = Passwords.hash

    def counted(self: Passwords, value: str) -> str:
        hashed.append(1)
        return original(self, value)

    monkeypatch.setattr(Passwords, "hash", counted)
    before = snapshot(w)
    for target in (other["user_id"], admin.user):
        refusal(reset(w, recruiter, target, new_password(), 1), 403, "ACCESS_DENIED")
        refusal(sessions(w, recruiter, target), 403, "ACCESS_DENIED")
        refusal(revoke_all(w, recruiter, target), 403, "ACCESS_DENIED")
    # A refused caller costs no Argon2 hash, and keeps a working session.
    assert hashed == []
    assert alive(w, recruiter) and alive(w, admin)
    for call, arguments in (
        ("SELECT cv.staff_sessions_v1(%s)", (other["user_id"],)),
        ("SELECT cv.staff_sessions_revoke_v1(%s,%s,%s)", (other["user_id"], uuid4(), digest("r"))),
        (
            "SELECT cv.staff_password_reset_v1(%s,%s,%s,1,%s)",
            (other["user_id"], uuid4(), digest("r"), FAKE_HASH),
        ),
    ):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with bound(w, recruiter) as db:
                db.execute(call, arguments)
    assert snapshot(w) == before


def test_the_session_list_is_trimmed(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    record = create(w, admin, "synthetic-listed")
    user = record["user_id"]
    oldest, middle, newest = (sign_in(w, "synthetic-listed") for _ in range(3))
    checked(w.client.post("/auth/v1/logout", headers=newest.headers()))
    stale = sign_in(w, "synthetic-listed")
    checked(w.client.post("/auth/v1/logout", headers=stale.headers()))
    with w.connect() as db:
        # A session that ended eight days ago is no longer listed.
        db.execute(
            "UPDATE cv.staff_session SET created_at=created_at-interval '8 days',"
            "expires_at=expires_at-interval '8 days',revoked_at=revoked_at-interval '8 days' "
            "WHERE id=%s",
            (stale.session,),
        )
        # One that merely expired yesterday is listed as expired, without a reason.
        expired = uuid4()
        db.execute(
            "INSERT INTO cv.staff_session(tenant_id,id,user_id,token_digest,expires_at,created_at)"
            " SELECT tenant_id,%s,user_id,%s,clock_timestamp()-interval '1 day',"
            "clock_timestamp()-interval '2 days' FROM cv.staff_session WHERE id=%s",
            (expired, digest(str(expired)), oldest.session),
        )
    listed = checked(sessions(w, admin, user))
    assert set(listed) == {"user_id", "sessions", "as_of"} and listed["user_id"] == user
    items = listed["sessions"]
    assert all(set(item) == SESSION_KEYS for item in items)
    assert [item["session_id"] for item in items] == [
        middle.session,
        oldest.session,
        newest.session,
        str(expired),
    ]
    assert [(i["state"], i["end_reason"], i["current"]) for i in items] == [
        ("active", None, False),
        ("active", None, False),
        ("ended", "logout", False),
        ("expired", None, False),
    ]
    assert items[0]["ended_at"] is None and items[2]["ended_at"] is not None
    assert items[3]["ended_at"] == items[3]["expires_at"]
    for word in ("token", "digest", "ip", "machine", "device", "address"):
        assert word not in str(sorted(SESSION_KEYS))
    assert "token_digest" not in str(listed) and digest(str(expired)) not in str(listed)

    # The caller's own session is the only one marked current.
    second = sign_in(w)
    mine = checked(sessions(w, admin, admin.user))["sessions"]
    assert {(i["session_id"], i["current"]) for i in mine} == {
        (admin.session, True),
        (second.session, False),
    }

    # At most one page, live sessions first.
    with w.connect() as db:
        for _ in range(30):
            made = uuid4()
            db.execute(
                "INSERT INTO cv.staff_session(tenant_id,id,user_id,token_digest,expires_at,"
                "created_at,revoked_at,end_reason) SELECT tenant_id,%s,user_id,%s,"
                "clock_timestamp()+interval '1 hour',clock_timestamp()-interval '1 hour',"
                "clock_timestamp()-interval '1 minute','revoked' "
                "FROM cv.staff_session WHERE id=%s",
                (made, digest(str(made)), oldest.session),
            )
    paged = checked(sessions(w, admin, user))["sessions"]
    page = checked(w.client.get("/staff/v1/access", headers=admin.headers()))["constraints"]
    assert len(paged) == page["page_size"] < 30
    assert [i["session_id"] for i in paged[:2]] == [middle.session, oldest.session]


def test_revoking_one_session_ends_it_for_every_call(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    create(w, admin, "synthetic-single")
    target, kept = sign_in(w, "synthetic-single"), sign_in(w, "synthetic-single")
    body = {"session_id": target.session}
    checked(w.client.post("/auth/v1/revoke", headers=admin.headers(), json=body))
    assert not alive(w, target) and alive(w, kept)
    assert reasons(w, target) == ["revoked"]
    assert audit(w, "session-revoke") == [(admin.user, target.session)]
    # A second revoke changes nothing and leaves no second entry.
    checked(w.client.post("/auth/v1/revoke", headers=admin.headers(), json=body))
    assert len(audit(w, "session-revoke")) == 1
    refusal(
        w.client.post(
            "/auth/v1/revoke", headers=admin.headers(), json={"session_id": admin.session}
        ),
        409,
        "USE_LOGOUT",
    )
    # A recruiter still ends their own other session, and nobody else's.
    other = sign_in(w, "synthetic-single")
    checked(
        w.client.post("/auth/v1/revoke", headers=kept.headers(), json={"session_id": other.session})
    )
    assert not alive(w, other) and alive(w, kept)
    refusal(
        w.client.post(
            "/auth/v1/revoke", headers=kept.headers(), json={"session_id": admin.session}
        ),
        403,
        "ACCESS_DENIED",
    )
    assert alive(w, admin) and alive(w, kept)


def test_revoking_every_session_of_a_person(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    record = create(w, admin, "synthetic-all")
    first, second = sign_in(w, "synthetic-all"), sign_in(w, "synthetic-all")
    gone = sign_in(w, "synthetic-all")
    checked(w.client.post("/auth/v1/logout", headers=gone.headers()))
    key = str(uuid4())
    result = checked(revoke_all(w, admin, record["user_id"], key))
    assert result == {"user_id": record["user_id"], "revoked": 2}
    assert not alive(w, first) and not alive(w, second)
    assert reasons(w, first, second, gone) == ["revoked", "revoked", "logout"]
    later = sign_in(w, "synthetic-all")
    assert checked(revoke_all(w, admin, record["user_id"], key)) == result
    assert alive(w, later)
    assert audit(w, "staff-sessions-revoke") == [(admin.user, record["user_id"])]
    # The listed sessions agree: one live, the rest ended with their reasons.
    listed = checked(sessions(w, admin, record["user_id"]))["sessions"]
    assert [(i["state"], i["end_reason"]) for i in listed] == [
        ("active", None),
        ("ended", "logout"),
        ("ended", "revoked"),
        ("ended", "revoked"),
    ]


def test_every_ending_records_its_reason(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    promoted = create(w, admin, "synthetic-promoted")
    disabled = create(w, admin, "synthetic-disabled")
    renamed = create(w, admin, "synthetic-renamed")
    create(w, admin, "synthetic-replaced")
    left = sign_in(w, "synthetic-promoted")
    checked(w.client.post("/auth/v1/logout", headers=left.headers()))
    assert reasons(w, left) == ["logout"]

    sessions_of = {name: sign_in(w, name) for name in ("synthetic-promoted", "synthetic-disabled")}
    for record, role, active in ((promoted, "admin", True), (disabled, "recruiter", False)):
        checked(
            w.client.post(
                f"{USERS}/{record['user_id']}",
                headers=admin.headers(),
                json={"expected_revision": record["revision"], "role": role, "active": active},
            )
        )
    assert reasons(w, *sessions_of.values()) == ["account_changed", "account_changed"]

    # A save that changes only the display name, or nothing, signs nobody out.
    staying = sign_in(w, "synthetic-renamed")
    revision = renamed["revision"]
    for extra in ({"display_name": "Nhân viên đổi tên"}, {}):
        saved = checked(
            w.client.post(
                f"{USERS}/{renamed['user_id']}",
                headers=admin.headers(),
                json={"expected_revision": revision, "role": "recruiter", "active": True, **extra},
            )
        )
        assert saved["revision"] == revision + 1 and saved["display_name"] == "Nhân viên đổi tên"
        revision = saved["revision"]
        assert alive(w, staying)
    assert reasons(w, staying) == [None]
    # The audit tells the updates that ended sessions from those that did not.
    assert audit(w, "staff-update") == [
        (admin.user, promoted["user_id"]),
        (admin.user, disabled["user_id"]),
    ]
    assert audit(w, "staff-rename") == [(admin.user, renamed["user_id"])] * 2

    # At the session limit a login may close the oldest session instead of being refused.
    full = [sign_in(w, "synthetic-replaced") for _ in range(3)]
    newer = sign_in(w, "synthetic-replaced", replace_oldest_session=True)
    assert reasons(w, *full) == ["replaced", None, None]
    assert not alive(w, full[0]) and alive(w, newer)


def test_display_names(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    name = "Trần Thị Bé Ánh"
    record = create(
        w, admin, "synthetic-named", display_name="  " + unicodedata.normalize("NFD", name) + " "
    )
    assert record["display_name"] == name
    with w.connect() as db:
        stored = db.execute(
            "SELECT display_name FROM cv.staff_user WHERE id=%s", (record["user_id"],)
        ).fetchone()
    assert stored == (name,)
    listed = checked(w.client.get(USERS, headers=admin.headers()))
    assert {r["login_name"]: r["display_name"] for r in listed} == {
        "synthetic-admin": None,
        "synthetic-named": name,
    }
    person = sign_in(w, "synthetic-named")
    assert person.identity["display_name"] == name
    assert checked(w.client.get("/auth/v1/session", headers=person.headers())) == person.identity
    access = checked(w.client.get("/staff/v1/access", headers=person.headers()))
    assert access["identity"]["display_name"] == name

    def update(revision: int, **extra: Any) -> Any:
        return w.client.post(
            f"{USERS}/{record['user_id']}",
            headers=admin.headers(),
            json={"expected_revision": revision, "role": "recruiter", "active": True, **extra},
        )

    kept = checked(update(record["revision"]))
    assert kept["display_name"] == name
    cleared = checked(update(kept["revision"], display_name=None))
    assert cleared["display_name"] is None
    blank = checked(update(cleared["revision"], display_name="Tên tạm"))
    assert blank["display_name"] == "Tên tạm"
    emptied = checked(update(blank["revision"], display_name="   "))
    assert emptied["display_name"] is None
    before = snapshot(w)
    for bad in (
        "a" * 81,
        "Tên" + chr(0x202E) + "đảo",
        "Hai\ndòng",
        "Hai" + chr(0x2028) + "dòng",
        "Tên" + chr(0x0600),
        "Tên" + chr(0xE000),
        "x" + chr(0x0301) * 5,
    ):
        refusal(update(emptied["revision"], display_name=bad), 422, "INPUT_INVALID")
        refusal(
            w.client.post(
                USERS,
                headers=admin.headers(),
                json={
                    "login_name": "synthetic-bad",
                    "password": w.password,
                    "role": "recruiter",
                    "display_name": bad,
                },
            ),
            422,
            "INPUT_INVALID",
        )
    assert snapshot(w) == before
    # The database checks on its own: the staff write and the column.
    for bad in (
        " Tên có khoảng trắng",
        chr(0x3000) + "Tên",
        "Tên" + chr(0x06DD),
        "Tên" + chr(0xE000),
    ):
        with pytest.raises(psycopg.Error) as refused:
            with bound(w, admin) as db:
                db.execute(
                    "SELECT cv.auth_staff_write('staff-update',%s,%s,%s)",
                    (
                        uuid4(),
                        digest("bad name"),
                        Jsonb(
                            {
                                "user_id": record["user_id"],
                                "expected_revision": emptied["revision"],
                                "role": "recruiter",
                                "active": True,
                                "display_name": bad,
                            }
                        ),
                    ),
                )
        assert refused.value.sqlstate == "P1981"
    for bad in (
        "Tên" + chr(0x0007),
        "Tên" + chr(0x200B),
        " Tên",
        "a" * 81,
        "",
        "Te" + chr(0x0301),
        # Format characters outside General Punctuation, private use, and white space other
        # than the ASCII space at either end.
        "Tên" + chr(0x0600),
        "Tên" + chr(0x06DD),
        "Tên" + chr(0x110BD),
        "Tên" + chr(0x1D173),
        "Tên" + chr(0xE000),
        "Tên" + chr(0x10FFFD),
        chr(0xA0) + "Tên",
        "Tên" + chr(0x3000),
    ):
        with pytest.raises(psycopg.errors.CheckViolation):
            with w.connect() as db:
                db.execute(
                    "UPDATE cv.staff_user SET display_name=%s WHERE id=%s",
                    (bad, record["user_id"]),
                )

    # An administrator renames themself and stays signed in; their role and state stay theirs.
    renamed = checked(
        w.client.post(
            f"{USERS}/{admin.user}",
            headers=admin.headers(),
            json={
                "expected_revision": 1,
                "role": "admin",
                "active": True,
                "display_name": "Quản trị viên",
            },
        )
    )
    assert renamed["display_name"] == "Quản trị viên" and renamed["revision"] == 2
    assert alive(w, admin)
    assert checked(w.client.get("/auth/v1/session", headers=admin.headers()))["display_name"] == (
        "Quản trị viên"
    )
    for role, active in (("recruiter", True), ("admin", False)):
        refusal(
            w.client.post(
                f"{USERS}/{admin.user}",
                headers=admin.headers(),
                json={"expected_revision": 2, "role": role, "active": active},
            ),
            403,
            "ACCESS_DENIED",
        )
    assert alive(w, admin)


def test_a_disabled_account_stays_disabled_after_a_reset(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    record = create(w, admin, "synthetic-dormant")
    target = sign_in(w, "synthetic-dormant")
    disabled = checked(
        w.client.post(
            f"{USERS}/{record['user_id']}",
            headers=admin.headers(),
            json={"expected_revision": record["revision"], "role": "recruiter", "active": False},
        )
    )
    assert reasons(w, target) == ["account_changed"]
    password = new_password()
    reset_record = checked(reset(w, admin, record["user_id"], password, disabled["revision"]))
    assert reset_record == {**disabled, "revision": disabled["revision"] + 1}
    assert reset_record["active"] is False
    # Neither password signs in while the account is disabled.
    for attempt in (password, w.password):
        refusal(
            w.client.post(
                "/auth/v1/login",
                json={
                    "instance_id": w.instance_id,
                    "login_name": "synthetic-dormant",
                    "password": attempt,
                },
            ),
            401,
            "AUTH_DENIED",
        )
    checked(
        w.client.post(
            f"{USERS}/{record['user_id']}",
            headers=admin.headers(),
            json={
                "expected_revision": reset_record["revision"],
                "role": "recruiter",
                "active": True,
            },
        )
    )
    dormant = sign_in(w, "synthetic-dormant", password)
    assert dormant.identity["password_change_required"] is True
    assert restricted_alive(w, dormant)
    checked(change_password(w, dormant, password, new_password()))
    assert alive(w, dormant)


def test_an_admin_resets_and_signs_out_another_administrator(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    other = create(w, admin, "synthetic-second-admin", role="admin")
    first, second = sign_in(w, "synthetic-second-admin"), sign_in(w, "synthetic-second-admin")
    revoked = checked(revoke_all(w, admin, other["user_id"]))
    assert revoked == {"user_id": other["user_id"], "revoked": 2}
    assert not alive(w, first) and not alive(w, second) and alive(w, admin)
    third = sign_in(w, "synthetic-second-admin")
    password = new_password()
    checked(reset(w, admin, other["user_id"], password, other["revision"]))
    assert not alive(w, third) and reasons(w, third) == ["password_reset"]
    back = sign_in(w, "synthetic-second-admin", password)
    assert back.identity["role"] == "admin"
    assert back.identity["password_change_required"] is True
    # Until the reset password is changed, staff management routes are blocked.
    refusal(reset(w, back, admin.user, new_password(), 1), 403, "PASSWORD_CHANGE_REQUIRED")
    checked(change_password(w, back, password, new_password()))
    # There is no rank between administrators: once unlocked, the second one may reset in return.
    checked(reset(w, back, admin.user, new_password(), 1))
    assert not alive(w, admin) and alive(w, back)
    assert audit(w, "staff-password-reset") == [
        (admin.user, other["user_id"]),
        (back.user, admin.user),
    ]


def test_a_reset_waits_for_a_request_of_that_person_already_running(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    record = create(w, admin, "synthetic-running")
    target = sign_in(w, "synthetic-running")
    password = new_password()
    # A request of the target is running: its transaction has bound the session.
    running = bound(w, target)
    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(reset, w, admin, record["user_id"], password, record["revision"])
            deadline = time.monotonic() + w.configuration.lock_timeout_ms / 1000
            waited = False
            while time.monotonic() < deadline and not waited:
                with w.connect() as observer:
                    row = observer.execute(
                        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
                        "AND usename='cv_runtime' AND wait_event_type='Lock'"
                    ).fetchone()
                waited = bool(row and row[0] > 0)
                if not waited:
                    time.sleep(0.01)
            # The reset waits for that request, which ends under the authority it started with.
            assert waited and not future.done()
            running.execute("SELECT cv.auth_validate_transaction()")
            running.commit()
            response = future.result(timeout=w.settings.network.request_timeout_ms / 1000)
    finally:
        running.close()
    assert checked(response)["revision"] == record["revision"] + 1
    # Every request that starts after the reset is refused, at the bind of its session.
    assert not alive(w, target)
    with pytest.raises(psycopg.Error):
        with bound(w, target):
            pass
    assert reasons(w, target) == ["password_reset"]


def test_a_login_that_checked_the_old_password_is_refused_after_a_reset(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    record = create(w, admin, "synthetic-racing")
    old = stored_hash(w, "synthetic-racing")
    checked(reset(w, admin, record["user_id"], new_password(), record["revision"]))
    # The second step of a login that verified the old hash before the reset committed.
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with w.connect("cv_runtime") as db:
            db.execute(
                "SELECT cv.auth_login_finish_v2(%s,%s,%s,%s,false)",
                (w.instance_id, record["user_id"], old, digest("synthetic race")),
            )
    with w.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.staff_session WHERE user_id=%s", (record["user_id"],)
        ).fetchone() == (0,)


def test_a_reset_lets_a_throttled_person_sign_in_with_the_new_password(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    record = create(w, admin, "synthetic-throttled")
    attempt = {"instance_id": w.instance_id, "login_name": "synthetic-throttled"}
    for _ in range(5):
        refusal(
            w.client.post("/auth/v1/login", json={**attempt, "password": new_password()}),
            401,
            "AUTH_DENIED",
        )
    # The login is throttled: even the right password is refused for now.
    refusal(
        w.client.post("/auth/v1/login", json={**attempt, "password": w.password}),
        401,
        "AUTH_DENIED",
    )
    password = new_password()
    checked(reset(w, admin, record["user_id"], password, record["revision"]))
    with w.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.auth_attempt WHERE login_digest=%s",
            (digest("synthetic-throttled"),),
        ).fetchone() == (0,)
    returned = sign_in(w, "synthetic-throttled", password)
    assert returned.identity["password_change_required"] is True
    assert restricted_alive(w, returned)
    checked(change_password(w, returned, password, new_password()))
    assert alive(w, returned)


def test_a_revoke_key_belongs_to_one_person(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    first = create(w, admin, "synthetic-first")
    second = create(w, admin, "synthetic-second")
    kept = sign_in(w, "synthetic-second")
    key = str(uuid4())
    checked(revoke_all(w, admin, first["user_id"], key))
    refusal(revoke_all(w, admin, second["user_id"], key), 409, "IDEMPOTENCY_CONFLICT")
    assert alive(w, kept)
    assert audit(w, "staff-sessions-revoke") == [(admin.user, first["user_id"])]


def test_an_update_compares_both_active_flags(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    record = create(w, admin, "synthetic-flags")
    target = sign_in(w, "synthetic-flags")
    # The two flags disagree (written by hand): the record shows the account as disabled.
    with w.connect() as db:
        db.execute("UPDATE cv.staff_user SET active=false WHERE id=%s", (record["user_id"],))
    listed = checked(w.client.get(USERS, headers=admin.headers()))
    assert [r["active"] for r in listed if r["user_id"] == record["user_id"]] == [False]
    saved = checked(
        w.client.post(
            f"{USERS}/{record['user_id']}",
            headers=admin.headers(),
            json={"expected_revision": record["revision"], "role": "recruiter", "active": True},
        )
    )
    # Enabling it again is a change of state: its sessions end and the audit says so.
    assert saved["active"] is True
    assert reasons(w, target) == ["account_changed"]
    assert audit(w, "staff-update") == [(admin.user, record["user_id"])]
    assert audit(w, "staff-rename") == []


def test_staff_list_reports_sign_in_status_without_changing_write_receipts(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    created = create(w, admin, "synthetic-status")
    assert "signed_in" not in created and "last_sign_in_at" not in created

    def listed_row(user_id: str) -> dict[str, Any]:
        rows: list[dict[str, Any]] = checked(w.client.get(USERS, headers=admin.headers()))
        matches = [row for row in rows if row["user_id"] == user_id]
        assert len(matches) == 1
        return matches[0]

    admin_row = listed_row(admin.user)
    assert admin_row["signed_in"] is True and admin_row["last_sign_in_at"] is not None
    fresh_row = listed_row(created["user_id"])
    assert fresh_row["signed_in"] is False and fresh_row["last_sign_in_at"] is None

    first = sign_in(w, "synthetic-status")
    signed_in_row = listed_row(created["user_id"])
    assert signed_in_row["signed_in"] is True
    assert signed_in_row["last_sign_in_at"] is not None
    first_created = checked(sessions(w, admin, created["user_id"]))["sessions"][0]["created_at"]
    assert signed_in_row["last_sign_in_at"] == first_created

    checked(w.client.post("/auth/v1/logout", headers=first.headers()))
    signed_out_row = listed_row(created["user_id"])
    assert signed_out_row["signed_in"] is False
    assert signed_out_row["last_sign_in_at"] == first_created

    second = sign_in(w, "synthetic-status")
    second_row = listed_row(created["user_id"])
    assert second_row["signed_in"] is True and second_row["last_sign_in_at"] is not None
    checked(revoke_all(w, admin, created["user_id"]))
    assert not alive(w, second)
    revoked_row = listed_row(created["user_id"])
    assert revoked_row["signed_in"] is False
    assert revoked_row["last_sign_in_at"] == second_row["last_sign_in_at"]

    updated = checked(
        w.client.post(
            f"{USERS}/{created['user_id']}",
            headers=admin.headers(),
            json={"expected_revision": created["revision"], "role": "recruiter", "active": False},
        )
    )
    assert "signed_in" not in updated and "last_sign_in_at" not in updated
    reset_receipt = checked(
        reset(w, admin, created["user_id"], new_password(), updated["revision"])
    )
    assert "signed_in" not in reset_receipt and "last_sign_in_at" not in reset_receipt


def test_functions_and_tables_are_guarded(workspace: AuthWorkspace) -> None:
    w = workspace
    start(w)
    with w.connect() as db:
        functions = db.execute(
            "SELECT p.oid::regprocedure::text,pg_get_userbyid(p.proowner),p.prosecdef,p.proconfig,"
            "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
            "has_function_privilege('public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_probe',p.oid,'EXECUTE') FROM pg_proc p "
            "WHERE p.pronamespace='cv'::regnamespace AND (p.proname=ANY(%s) "
            "OR p.oid::regprocedure::text=ANY(%s)) ORDER BY 1",
            (list(ENTRYPOINTS), ["cv." + name for name in REPLACED]),
        ).fetchall()
        tables = db.execute(
            "SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,"
            "has_table_privilege('cv_runtime',c.oid,'SELECT,INSERT,UPDATE,DELETE'),"
            "has_any_column_privilege('cv_runtime',c.oid,'SELECT,INSERT,UPDATE'),"
            "has_table_privilege('cv_public',c.oid,'SELECT,INSERT,UPDATE,DELETE') "
            "FROM pg_class c WHERE c.oid IN "
            "('cv.staff_user'::regclass,'cv.staff_session'::regclass) ORDER BY 1"
        ).fetchall()
        first = acl_snapshot(db)
    assert len(functions) == len(ENTRYPOINTS) + len(REPLACED)
    for name, owner, definer, settings, runtime, public, web, probe in functions:
        assert owner == "cv_guard" and definer, name
        assert settings and "search_path=pg_catalog, cv" in settings, name
        assert (runtime, public, web, probe) == (True, False, False, False), name
    assert tables == [
        ("staff_session", True, True, False, False, False),
        ("staff_user", True, True, False, False, False),
    ]
    with w.connect() as db:
        assert acl_snapshot(db) == first


@pytest.fixture
def predecessor(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[AuthWorkspace]:
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision=PREDECESSOR
    ) as value:
        yield value


def definitions(w: AuthWorkspace) -> list[tuple[str, str]]:
    with w.connect() as db:
        rows = db.execute(
            "SELECT n,pg_get_functiondef(('cv.'||n)::regprocedure) FROM unnest(%s::text[]) n "
            "ORDER BY 1",
            (list(REPLACED),),
        ).fetchall()
    return [(str(a), str(b)) for a, b in rows]


def test_empty_database_downgrade_and_upgrade(predecessor: AuthWorkspace) -> None:
    # A populated database never goes down (apps/api/migrations/env.py), so the six functions
    # are compared on an empty one, made at 0061 and taken up to 0062 and back.
    w = predecessor
    before = definitions(w)
    with w.connect() as db:
        acl = acl_snapshot(db)
    migrate(w, "upgrade", HEAD)
    assert migration_revision(w) == HEAD
    with w.connect() as db:
        head_acl = acl_snapshot(db)
    assert definitions(w) != before
    migrate(w, "downgrade", PREDECESSOR)
    assert migration_revision(w) == PREDECESSOR
    with w.connect() as db:
        assert db.execute(
            "SELECT (SELECT count(*) FROM pg_attribute WHERE NOT attisdropped AND "
            "((attrelid='cv.staff_user'::regclass AND attname='display_name') OR "
            "(attrelid='cv.staff_session'::regclass AND attname='end_reason'))),"
            "(SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
            "AND proname=ANY(%s)),has_schema_privilege('cv_guard','cv','CREATE')",
            (list(ENTRYPOINTS),),
        ).fetchone() == (0, 0, False)
        assert acl_snapshot(db) == acl
    # 0018's and 0049's functions, exactly as they were.
    assert definitions(w) == before
    migrate(w, "upgrade", HEAD)
    assert migration_revision(w) == HEAD
    with w.connect() as db:
        assert acl_snapshot(db) == head_acl
