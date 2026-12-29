"""The message box and the announcements (0061) on a real database: who reaches which thread,
how an attached application is shown to each reader, unread counts, announcements and read
receipts, that every erasure path removes the messages pointing at the erased person, that
an administrator's delete leaves an audit entry without the text, and that the privacy fence
deletes it again from a restored older copy."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from cv_api.standalone import journal
from cv_api.standalone.layout import Layout
from network_fixture import network_workspace
from test_application_migration import migrate, migration_revision
from test_applications import Recruitment, authority, checked, refusal
from test_candidate_erasure import candidate_of, erase, rows_left, scopes_of, withdraw
from test_integrity_signals import recruitment
from test_privacy_fence import dump_of, restored
from test_screening import acl_snapshot, app_id, apply

from scripts.standalone_payload import write_app

__all__ = ["recruitment"]

HEAD = "0075_latest_reading_facts"
PREDECESSOR = "0060_screening_board_v3"
THREADS = "/staff/v1/support/threads"
UNREAD = "/staff/v1/support/unread"
ANNOUNCEMENTS = "/staff/v1/announcements"
REPLAY = "SELECT cv.privacy_fence_replay_v1(%s,%s,%s,%s)"
TABLES = (
    "center_announcement",
    "center_announcement_read",
    "support_deleted_key",
    "support_message",
    "support_thread",
    "support_thread_read",
)
ENTRYPOINTS = (
    "announcement_archive_v1",
    "announcement_create_v1",
    "announcement_delete_v1",
    "announcement_read_v1",
    "announcement_receipts_v1",
    "announcements_v1",
    "support_message_delete_v1",
    "support_message_send_v1",
    "support_messages_v1",
    "support_thread_read_v1",
    "support_threads_v1",
    "support_unread_totals_v1",
)
INTERNAL = (
    "announcement_audience_v1",
    "announcement_record_v1",
    "center_announcement_guard_v1",
    "support_actor_v1",
    "support_message_record_v1",
    "support_thread_guard_v1",
    "support_thread_record_v1",
    "support_thread_v1",
    "support_unread_v1",
)


def recruiter_of(r: Recruitment) -> Any:
    """A second staff member (role recruiter) of the same centre."""
    w = r.workspace
    login = "synthetic-chat-" + uuid4().hex
    checked(
        w.client.post(
            "/staff/v1/users",
            headers=r.admin.headers(),
            json={"login_name": login, "password": w.password, "role": "recruiter"},
        )
    )
    return authority(w.login(login))


def send(
    r: Recruitment,
    who: Any,
    staff: str,
    body: str,
    application: str | None = None,
    key: str | None = None,
) -> Any:
    payload: dict[str, Any] = {"body": body}
    if application is not None:
        payload["application_id"] = application
    return r.workspace.client.post(
        f"{THREADS}/{staff}/messages", headers=who.headers(key), json=payload
    )


def sent(r: Recruitment, who: Any, staff: str, body: str, **extra: Any) -> dict[str, Any]:
    message: dict[str, Any] = checked(send(r, who, staff, body, **extra), 201)["message"]
    return message


def page(r: Recruitment, who: Any, staff: str, **params: Any) -> dict[str, Any]:
    return checked(
        r.workspace.client.get(f"{THREADS}/{staff}/messages", headers=who.headers(), params=params)
    )


def threads(r: Recruitment, who: Any) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = checked(r.workspace.client.get(THREADS, headers=who.headers()))[
        "items"
    ]
    return items


def unread(r: Recruitment, who: Any) -> dict[str, Any]:
    return checked(r.workspace.client.get(UNREAD, headers=who.headers()))


def mark(r: Recruitment, who: Any, staff: str, through: int) -> Any:
    return r.workspace.client.post(
        f"{THREADS}/{staff}/read", headers=who.headers(), json={"through_seq": through}
    )


def stored(r: Recruitment, message_ids: list[str]) -> int:
    """Messages still in the database, read as the database owner."""
    with r.workspace.connect() as db:
        db.execute("SET LOCAL ROLE cv_guard")
        row = db.execute(
            "SELECT count(*) FROM cv.support_message WHERE id=ANY(%s)",
            ([UUID(m) for m in message_ids],),
        ).fetchone()
    assert row is not None
    return int(row[0])


def announce(r: Recruitment, title: str, body: str, key: str | None = None) -> Any:
    return r.workspace.client.post(
        ANNOUNCEMENTS, headers=r.admin.headers(key), json={"title": title, "body": body}
    )


def announcements(r: Recruitment, who: Any, **params: Any) -> Any:
    return r.workspace.client.get(ANNOUNCEMENTS, headers=who.headers(), params=params)


def test_staff_reach_their_own_thread_only_and_an_admin_reaches_every_one(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    other = recruiter_of(r)
    mine, theirs = r.recruiter.user, other.user
    # Reading never makes a thread.
    assert threads(r, r.recruiter) == [] and threads(r, r.admin) == []
    assert page(r, r.recruiter, mine)["items"] == []
    assert threads(r, r.admin) == []

    first = sent(r, r.recruiter, mine, "Em cần hỗ trợ phân quyền (hư cấu)")
    assert (first["seq"], first["author_side"], first["reference"]) == (1, "staff", None)
    sent(r, other, theirs, "Tin của nhân viên khác (hư cấu)")

    [own] = threads(r, r.recruiter)
    assert own["staff_user_id"] == mine and own["unread"] == 0
    refusal(
        r.workspace.client.get(f"{THREADS}/{theirs}/messages", headers=r.recruiter.headers()),
        404,
        "SUPPORT_THREAD_NOT_FOUND",
    )
    refusal(send(r, r.recruiter, theirs, "Xen vào (hư cấu)"), 404, "SUPPORT_THREAD_NOT_FOUND")
    refusal(mark(r, r.recruiter, theirs, 1), 404, "SUPPORT_THREAD_NOT_FOUND")
    # An administrator has no thread of its own, and staff cannot open one in its name.
    refusal(
        send(r, r.recruiter, r.admin.user, "Gửi nhầm (hư cấu)"), 404, "SUPPORT_THREAD_NOT_FOUND"
    )
    refusal(send(r, r.admin, r.admin.user, "Tự nhắn (hư cấu)"), 404, "SUPPORT_THREAD_NOT_FOUND")
    refusal(send(r, r.admin, str(uuid4()), "Không ai (hư cấu)"), 404, "SUPPORT_THREAD_NOT_FOUND")

    listed = {t["staff_user_id"]: t for t in threads(r, r.admin)}
    assert set(listed) == {mine, theirs}
    assert listed[mine]["unread"] == 1 and listed[mine]["last_message_side"] == "staff"
    answer = sent(r, r.admin, mine, "Anh đã cấp quyền (hư cấu)")
    assert (answer["seq"], answer["author_side"]) == (2, "admin")
    shown = page(r, r.recruiter, mine)
    assert [m["author_side"] for m in shown["items"]] == ["staff", "admin"]
    assert "Tin của nhân viên khác" not in str(shown)
    assert [m["body"] for m in page(r, other, theirs)["items"]] == [
        "Tin của nhân viên khác (hư cấu)"
    ]

    # A staff member without a thread gets one when the administrator writes first.
    third = recruiter_of(r)
    assert threads(r, third) == []
    sent(r, r.admin, third.user, "Chào bạn mới (hư cấu)")
    assert [t["staff_user_id"] for t in threads(r, third)] == [third.user]
    assert unread(r, third)["messages"] == 1
    # Not reachable without a session.
    assert r.workspace.client.get(THREADS).status_code == 401


def test_both_roles_gain_the_message_permissions_and_keep_the_others(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    business = [
        "company.read",
        "company.write",
        "position.read",
        "position.write",
        "candidate.read",
        "candidate.write",
    ]
    messages = ["support.read", "support.write", "announcement.read"]
    for who, expected in [
        (
            r.admin,
            ["staff.manage", *business, *messages, "support.manage", "announcement.manage"],
        ),
        (r.recruiter, [*business, *messages]),
    ]:
        access = checked(r.workspace.client.get("/staff/v1/access", headers=who.headers()))
        assert access["permissions"] == expected


def test_a_resent_message_is_stored_once(recruitment: Recruitment) -> None:
    r = recruitment
    key = str(uuid4())
    first = checked(send(r, r.recruiter, r.recruiter.user, "Gửi lại (hư cấu)", key=key), 201)
    again = checked(send(r, r.recruiter, r.recruiter.user, "Gửi lại (hư cấu)", key=key), 201)
    assert (first["replayed"], again["replayed"]) == (False, True)
    assert again["message"] == first["message"]
    refusal(
        send(r, r.recruiter, r.recruiter.user, "Nội dung khác (hư cấu)", key=key),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    assert [m["id"] for m in page(r, r.recruiter, r.recruiter.user)["items"]] == [
        first["message"]["id"]
    ]


def test_pages_go_back_by_message_number(recruitment: Recruitment) -> None:
    r = recruitment
    staff = r.recruiter.user
    for number in range(1, 6):
        sent(r, r.recruiter, staff, f"Tin số {number} (hư cấu)")
    newest = page(r, r.recruiter, staff, limit=2)
    assert [m["seq"] for m in newest["items"]] == [4, 5]
    assert (newest["has_more"], newest["next_before"]) == (True, 4)
    middle = page(r, r.recruiter, staff, limit=2, before=4)
    assert [m["seq"] for m in middle["items"]] == [2, 3] and middle["next_before"] == 2
    oldest = page(r, r.recruiter, staff, limit=2, before=2)
    assert [m["seq"] for m in oldest["items"]] == [1]
    assert (oldest["has_more"], oldest["next_before"]) == (False, None)
    for wrong in ({"limit": 0}, {"limit": 101}, {"before": 0}):
        refusal(
            r.workspace.client.get(
                f"{THREADS}/{staff}/messages", headers=r.recruiter.headers(), params=wrong
            ),
            422,
            "SUPPORT_INPUT_INVALID",
        )


def test_unread_counts_follow_each_readers_mark(recruitment: Recruitment) -> None:
    r = recruitment
    staff = r.recruiter.user
    sent(r, r.recruiter, staff, "Một (hư cấu)")
    sent(r, r.recruiter, staff, "Hai (hư cấu)")
    # Own messages are never unread.
    assert unread(r, r.recruiter) == {"messages": 0, "announcements": 0, "total": 0}
    assert unread(r, r.admin)["messages"] == 2
    assert checked(mark(r, r.admin, staff, 1)) == {
        "staff_user_id": staff,
        "read_seq": 1,
        "unread": 1,
    }
    assert checked(mark(r, r.admin, staff, 2))["unread"] == 0
    # A mark never goes back.
    assert checked(mark(r, r.admin, staff, 1))["read_seq"] == 2
    sent(r, r.admin, staff, "Ba (hư cấu)")
    assert unread(r, r.recruiter)["messages"] == 1
    assert unread(r, r.admin)["messages"] == 0
    # Never past the newest message: one sent later stays unread.
    assert checked(mark(r, r.recruiter, staff, 99))["read_seq"] == 3
    sent(r, r.admin, staff, "Bốn (hư cấu)")
    assert unread(r, r.recruiter)["messages"] == 1
    # Each administrator has its own mark.
    [listed] = threads(r, r.admin)
    assert (listed["read_seq"], listed["unread"]) == (2, 0)
    refusal(mark(r, r.recruiter, staff, -1), 422, "SUPPORT_INPUT_INVALID")


def test_an_attached_application_must_be_one_the_sender_can_open(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    staff = r.recruiter.user
    application = apply(r, "Trần Thị Đính (hư cấu)")
    message = sent(r, r.recruiter, staff, "Nhờ xem hồ sơ (hư cấu)", application=app_id(application))
    reference = message["reference"]
    assert reference["state"] == "visible"
    assert reference["application_id"] == app_id(application)
    assert reference["candidate_name"] == "Trần Thị Đính (hư cấu)"
    assert reference["position_title"]
    # A made-up id, and an application the sender can no longer open.
    refusal(
        send(r, r.recruiter, staff, "Hồ sơ giả (hư cấu)", application=str(uuid4())),
        404,
        "SUPPORT_REFERENCE_NOT_FOUND",
    )
    closed = apply(r, "Lê Văn Rút (hư cấu)")
    withdraw(r, closed)
    for who, thread in ((r.recruiter, staff), (r.admin, staff)):
        refusal(
            send(r, who, thread, "Hồ sơ đã rút (hư cấu)", application=app_id(closed)),
            404,
            "SUPPORT_REFERENCE_NOT_FOUND",
        )
    assert stored(r, [message["id"]]) == 1


def test_a_reader_who_cannot_open_the_application_sees_no_name(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    staff = r.recruiter.user
    name = "Phan Văn Kín (hư cấu)"
    application = apply(r, name)
    sent(r, r.recruiter, staff, "Hồ sơ này cần xem (hư cấu)", application=app_id(application))
    for who in (r.recruiter, r.admin):
        [item] = page(r, who, staff)["items"]
        assert item["reference"]["candidate_name"] == name
    withdraw(r, application)
    for who in (r.recruiter, r.admin):
        response = r.workspace.client.get(f"{THREADS}/{staff}/messages", headers=who.headers())
        [item] = checked(response)["items"]
        # The message stays; what it pointed at is only "unavailable".
        assert item["body"] == "Hồ sơ này cần xem (hư cấu)"
        assert item["reference"] == {"state": "unavailable"}
        assert "Kín" not in response.text and app_id(application) not in response.text
        assert candidate_of(application) not in response.text


def test_erasing_the_candidate_erases_the_messages_pointing_at_them(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    staff = r.recruiter.user
    application = apply(r, "Võ Thị Xóa (hư cấu)")
    pointing = sent(r, r.recruiter, staff, "Xem giúp (hư cấu)", application=app_id(application))
    answer = sent(r, r.admin, staff, "Đã xem (hư cấu)", application=app_id(application))
    plain = sent(r, r.recruiter, staff, "Câu hỏi khác (hư cấu)")
    candidate = candidate_of(application)
    scopes = scopes_of(r, candidate)
    checked(erase(r, candidate))
    assert rows_left(r, scopes) == {}
    assert stored(r, [pointing["id"], answer["id"]]) == 0
    assert [m["id"] for m in page(r, r.recruiter, staff)["items"]] == [plain["id"]]
    # The thread goes on numbering after the gap.
    assert sent(r, r.recruiter, staff, "Tiếp (hư cấu)")["seq"] == 4


def test_a_replayed_erasure_erases_the_messages_too(recruitment: Recruitment) -> None:
    r = recruitment
    staff = r.recruiter.user
    application = apply(r, "Đỗ Văn Rào (hư cấu)")
    pointing = sent(r, r.recruiter, staff, "Hồ sơ cũ (hư cấu)", application=app_id(application))
    [scope] = scopes_of(r, candidate_of(application))
    with r.workspace.connect() as db:
        db.execute(REPLAY, ("erasure", UUID(r.admin.tenant), scope, datetime.now(UTC)))
    assert rows_left(r, [scope]) == {}
    assert stored(r, [pointing["id"]]) == 0


def test_an_admin_deletes_a_message_and_the_journal_keeps_no_text(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    staff = r.recruiter.user
    body = "Lỡ gửi mật khẩu SYNTHETIC-xoa-9c1 (hư cấu)"
    sender_key = str(uuid4())
    message = sent(r, r.recruiter, staff, body, key=sender_key)
    path = f"/staff/v1/support/messages/{message['id']}/delete"
    refusal(
        r.workspace.client.post(path, headers=r.recruiter.headers()), 403, "SUPPORT_ACCESS_DENIED"
    )
    key = str(uuid4())
    deleted = checked(r.workspace.client.post(path, headers=r.admin.headers(key)))
    assert deleted == {"id": message["id"], "replayed": False}
    again = checked(r.workspace.client.post(path, headers=r.admin.headers(key)))
    assert again == {"id": message["id"], "replayed": True}
    refusal(
        r.workspace.client.post(path, headers=r.admin.headers()), 404, "SUPPORT_MESSAGE_NOT_FOUND"
    )
    assert stored(r, [message["id"]]) == 0
    assert page(r, r.recruiter, staff)["items"] == []
    # The sender's retry of the lost response does not bring the deleted text back.
    refusal(send(r, r.recruiter, staff, body, key=sender_key), 404, "SUPPORT_MESSAGE_NOT_FOUND")
    assert page(r, r.recruiter, staff)["items"] == []
    with r.workspace.connect() as db:
        db.execute("SET LOCAL ROLE cv_guard")
        tombstone = db.execute(
            "SELECT to_jsonb(k)::text FROM cv.support_deleted_key k WHERE client_key=%s",
            (UUID(sender_key),),
        ).fetchall()
        journal = db.execute(
            "SELECT action,actor_id,scope_id,to_jsonb(a)::text FROM cv.audit_event a "
            "WHERE record_id=%s",
            (UUID(message["id"]),),
        ).fetchall()
        receipts = db.execute(
            "SELECT to_jsonb(c)::text FROM cv.command_result_v2 c WHERE result_id=%s",
            (UUID(message["id"]),),
        ).fetchall()
    assert [(a, str(u), s) for a, u, s, _ in journal] == [
        ("support.message_delete", r.admin.user, None)
    ]
    assert len(receipts) == 1 and len(tombstone) == 1
    for text in [row[3] for row in journal] + [row[0] for row in receipts + tombstone]:
        assert "SYNTHETIC-xoa-9c1" not in text and "mật khẩu" not in text


def test_announcements_are_written_by_an_admin_and_read_by_everyone(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    refusal(
        r.workspace.client.post(
            ANNOUNCEMENTS,
            headers=r.recruiter.headers(),
            json={"title": "Không được (hư cấu)", "body": "Nội dung"},
        ),
        403,
        "ANNOUNCEMENT_ACCESS_DENIED",
    )
    key = str(uuid4())
    created = checked(announce(r, "Lịch họp (hư cấu)", "Họp lúc 9h00.\nPhòng 2.", key), 201)
    assert created["replayed"] is False
    notice = created["announcement"]
    assert (notice["read_count"], notice["recipient_count"]) == (0, 1)
    assert notice["read_at"] is not None  # the author has read it
    again = checked(announce(r, "Lịch họp (hư cấu)", "Họp lúc 9h00.\nPhòng 2.", key), 201)
    assert again["replayed"] is True and again["announcement"]["id"] == notice["id"]
    refusal(announce(r, "Lịch khác (hư cấu)", "Khác", key), 409, "IDEMPOTENCY_CONFLICT")

    assert unread(r, r.recruiter)["announcements"] == 1
    assert unread(r, r.admin)["announcements"] == 0
    [seen] = checked(announcements(r, r.recruiter))["items"]
    assert (seen["read_at"], seen["read_count"], seen["recipient_count"]) == (None, None, None)
    first = checked(
        r.workspace.client.post(
            f"{ANNOUNCEMENTS}/{notice['id']}/read", headers=r.recruiter.headers()
        )
    )
    assert first["read_at"] is not None
    second = checked(
        r.workspace.client.post(
            f"{ANNOUNCEMENTS}/{notice['id']}/read", headers=r.recruiter.headers()
        )
    )
    assert second["read_at"] == first["read_at"]
    assert unread(r, r.recruiter) == {"messages": 0, "announcements": 0, "total": 0}
    receipts = f"{ANNOUNCEMENTS}/{notice['id']}/receipts"
    refusal(
        r.workspace.client.get(receipts, headers=r.recruiter.headers()),
        403,
        "ANNOUNCEMENT_ACCESS_DENIED",
    )
    [receipt] = checked(r.workspace.client.get(receipts, headers=r.admin.headers()))["items"]
    assert (receipt["user_id"], receipt["role"]) == (r.recruiter.user, "recruiter")
    assert receipt["read_at"] == first["read_at"]
    [listed] = checked(announcements(r, r.admin))["items"]
    assert (listed["read_count"], listed["recipient_count"]) == (1, 1)


def every_page(r: Recruitment, who: Any, **params: Any) -> list[list[dict[str, Any]]]:
    """Every page of the announcements, each asked for by the `next_before` of the one before.
    Each cursor must be older than the one before it, and the walk is bounded, so a cursor
    that does not move fails the test instead of looping."""
    pages: list[list[dict[str, Any]]] = []
    cursor: dict[str, Any] = {}
    previous: tuple[datetime, UUID] | None = None
    for _ in range(20):
        listed = checked(announcements(r, who, **params, **cursor))
        pages.append(listed["items"])
        assert (listed["next_before"] is None) is (not listed["has_more"])
        if not listed["has_more"]:
            return pages
        last = listed["items"][-1]
        assert listed["next_before"] == {"at": last["created_at"], "id": last["id"]}
        here = (datetime.fromisoformat(last["created_at"]), UUID(last["id"]))
        assert previous is None or here < previous
        previous = here
        cursor = {"before_at": last["created_at"], "before_id": last["id"]}
    raise AssertionError("announcement paging did not end")


def test_announcement_pages_reach_every_one_once(recruitment: Recruitment) -> None:
    r = recruitment
    made = [
        checked(announce(r, f"Thông báo {n} (hư cấu)", "Nội dung (hư cấu)."), 201)["announcement"]
        for n in range(4)
    ]
    # Two more at the very instant of the second: the id orders those three.
    tied = [uuid4(), uuid4()]
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT tenant_id,author_id,created_at FROM cv.center_announcement WHERE id=%s",
            (UUID(made[1]["id"]),),
        ).fetchone()
        assert row is not None
        for n, ident in enumerate(tied):
            db.execute(
                "INSERT INTO cv.center_announcement(tenant_id,id,author_id,title,body,client_key,"
                "request_digest,created_at) VALUES(%s,%s,%s,%s,%s,%s,repeat('0',64),%s)",
                (row[0], ident, row[1], f"Cùng lúc {n} (hư cấu)", "Nội dung.", uuid4(), row[2]),
            )
    checked(
        r.workspace.client.post(
            f"{ANNOUNCEMENTS}/{made[2]['id']}/archive", headers=r.admin.headers()
        )
    )
    archived = made[2]["id"]
    every = {n["id"] for n in made} | {str(ident) for ident in tied}

    def newest_first(items: list[dict[str, Any]]) -> list[str]:
        order = sorted(
            items,
            key=lambda n: (datetime.fromisoformat(n["created_at"]), UUID(n["id"])),
            reverse=True,
        )
        return [n["id"] for n in order]

    # Staff: the five in force, two at a time, each once, newest first.
    pages = every_page(r, r.recruiter, limit=2)
    assert [len(p) for p in pages] == [2, 2, 1]
    seen = [n for p in pages for n in p]
    assert [n["id"] for n in seen] == newest_first(seen)
    assert {n["id"] for n in seen} == every - {archived} and len(seen) == 5
    # An administrator with the archived ones: six, the last page full and the end.
    pages = every_page(r, r.admin, limit=2, include_archived="true")
    assert [len(p) for p in pages] == [2, 2, 2]
    everything = [n for p in pages for n in p]
    assert [n["id"] for n in everything] == newest_first(everything)
    assert {n["id"] for n in everything} == every and len(everything) == 6

    # Reading each listed one clears what the staff member had not read, older pages included.
    assert unread(r, r.recruiter)["announcements"] == 5
    for notice in seen:
        checked(
            r.workspace.client.post(
                f"{ANNOUNCEMENTS}/{notice['id']}/read", headers=r.recruiter.headers()
            )
        )
    assert unread(r, r.recruiter) == {"messages": 0, "announcements": 0, "total": 0}
    assert all(n["read_at"] for p in every_page(r, r.recruiter, limit=2) for n in p)

    # Both parts of the cursor or neither; nothing of the input comes back.
    last = seen[1]
    for wrong in (
        {"before_at": last["created_at"]},
        {"before_id": last["id"]},
        {"before_at": last["created_at"][:19], "before_id": last["id"]},
        {"limit": 0},
        {"limit": 101},
    ):
        response = announcements(r, r.recruiter, **wrong)
        refusal(response, 422, "ANNOUNCEMENT_INPUT_INVALID")
        assert last["id"] not in response.text


def test_an_announcement_is_archived_after_the_clock_is_set_back(recruitment: Recruitment) -> None:
    r = recruitment
    notice = checked(announce(r, "Nghỉ lễ (hư cấu)", "Nghỉ từ thứ Hai."), 201)["announcement"]
    with r.workspace.connect() as db:
        db.execute("SET session_replication_role=replica")
        db.execute("UPDATE cv.center_announcement SET created_at=created_at+interval '1 day'")
    archive = f"{ANNOUNCEMENTS}/{notice['id']}/archive"
    checked(r.workspace.client.post(archive, headers=r.admin.headers()))
    assert checked(announcements(r, r.recruiter))["items"] == []


def test_an_archived_announcement_leaves_staff_and_a_deleted_one_leaves_a_journal(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    notice = checked(announce(r, "Nghỉ lễ (hư cấu)", "Nghỉ từ thứ Hai."), 201)["announcement"]
    author_key = str(uuid4())
    other = checked(announce(r, "Bảo trì (hư cấu)", "Máy chủ bảo trì.", author_key), 201)[
        "announcement"
    ]
    checked(
        r.workspace.client.post(
            f"{ANNOUNCEMENTS}/{other['id']}/read", headers=r.recruiter.headers()
        )
    )
    archive = f"{ANNOUNCEMENTS}/{notice['id']}/archive"
    refusal(
        r.workspace.client.post(archive, headers=r.recruiter.headers()),
        403,
        "ANNOUNCEMENT_ACCESS_DENIED",
    )
    archived = checked(r.workspace.client.post(archive, headers=r.admin.headers()))
    assert archived["announcement"]["archived_at"] is not None
    # Archiving again changes nothing.
    assert (
        checked(r.workspace.client.post(archive, headers=r.admin.headers()))["announcement"][
            "archived_at"
        ]
        == archived["announcement"]["archived_at"]
    )
    assert [n["id"] for n in checked(announcements(r, r.recruiter))["items"]] == [other["id"]]
    refusal(
        announcements(r, r.recruiter, include_archived="true"), 403, "ANNOUNCEMENT_ACCESS_DENIED"
    )
    refusal(
        r.workspace.client.post(
            f"{ANNOUNCEMENTS}/{notice['id']}/read", headers=r.recruiter.headers()
        ),
        404,
        "ANNOUNCEMENT_NOT_FOUND",
    )
    assert unread(r, r.recruiter)["announcements"] == 0
    everything = checked(announcements(r, r.admin, include_archived="true"))["items"]
    assert {n["id"] for n in everything} == {notice["id"], other["id"]}

    delete = f"{ANNOUNCEMENTS}/{other['id']}/delete"
    refusal(
        r.workspace.client.post(delete, headers=r.recruiter.headers()),
        403,
        "ANNOUNCEMENT_ACCESS_DENIED",
    )
    key = str(uuid4())
    assert checked(r.workspace.client.post(delete, headers=r.admin.headers(key))) == {
        "id": other["id"],
        "replayed": False,
    }
    assert checked(r.workspace.client.post(delete, headers=r.admin.headers(key)))["replayed"]
    refusal(
        r.workspace.client.post(delete, headers=r.admin.headers()), 404, "ANNOUNCEMENT_NOT_FOUND"
    )
    # The author's retry of the lost response does not publish it again.
    refusal(
        announce(r, "Bảo trì (hư cấu)", "Máy chủ bảo trì.", author_key),
        404,
        "ANNOUNCEMENT_NOT_FOUND",
    )
    remaining = checked(announcements(r, r.admin, include_archived="true"))["items"]
    assert [n["id"] for n in remaining] == [notice["id"]]
    with r.workspace.connect() as db:
        db.execute("SET LOCAL ROLE cv_guard")
        reads = db.execute(
            "SELECT count(*) FROM cv.center_announcement_read WHERE announcement_id=%s",
            (UUID(other["id"]),),
        ).fetchone()
        journal = db.execute(
            "SELECT action,to_jsonb(a)::text FROM cv.audit_event a WHERE record_id=%s "
            "ORDER BY created_at",
            (UUID(other["id"]),),
        ).fetchall()
    assert reads == (0,)
    assert [row[0] for row in journal] == ["announcement.create", "announcement.delete"]
    assert all("Bảo trì" not in row[1] and "Máy chủ" not in row[1] for row in journal)


def test_a_restored_older_copy_loses_what_an_admin_deleted_again(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """The owner's decision of 15/12/2026: an administrator's delete of a message or an
    announcement is fenced like an erasure. A copy made before the delete holds both; once the
    journal is replayed onto it, as a restore does, both are gone and the senders' retries are
    refused there too. The fence and the journal hold ids and times only."""
    r = recruitment
    staff = r.recruiter.user
    body = "Số tài khoản SYNTHETIC-rao-7d2 (hư cấu)"
    title, text = "Thông báo lỡ đăng (hư cấu)", "Nội dung SYNTHETIC-rao-8e3 (hư cấu)"
    sender_key, author_key = str(uuid4()), str(uuid4())
    message = sent(r, r.recruiter, staff, body, key=sender_key)
    notice = checked(announce(r, title, text, author_key), 201)["announcement"]
    checked(
        r.workspace.client.post(
            f"{ANNOUNCEMENTS}/{notice['id']}/read", headers=r.recruiter.headers()
        )
    )
    # The copy made before the deletes: what an older backup holds.
    archive = dump_of(r, tmp_path)

    with r.workspace.connect() as listener:
        listener.autocommit = True
        listener.execute("LISTEN cv_privacy_fence")
        checked(
            r.workspace.client.post(
                f"/staff/v1/support/messages/{message['id']}/delete", headers=r.admin.headers()
            )
        )
        checked(
            r.workspace.client.post(
                f"{ANNOUNCEMENTS}/{notice['id']}/delete", headers=r.admin.headers()
            )
        )
        # Each delete tells the running application to write the journal, at its commit.
        heard = list(listener.notifies(timeout=5.0, stop_after=2))
    assert [(n.channel, n.payload) for n in heard] == [("cv_privacy_fence", "")] * 2

    tenant = UUID(r.admin.tenant)
    deleted = {UUID(message["id"]), UUID(notice["id"])}
    with r.workspace.connect() as db:
        live = journal.stored(db)
        rows = db.execute(
            "SELECT to_jsonb(f)::text FROM cv.privacy_fence f WHERE subject_id=ANY(%s)",
            (list(deleted),),
        ).fetchall()
        kept = db.execute(
            "SELECT kind,client_key,deleted_at FROM cv.support_deleted_key "
            "WHERE client_key=ANY(%s) ORDER BY kind",
            ([UUID(sender_key), UUID(author_key)],),
        ).fetchall()
    fenced = {(row.kind, row.tenant, row.subject): row.at for row in live}
    assert set(fenced) == {
        ("message_deletion", tenant, UUID(message["id"])),
        ("announcement_deletion", tenant, UUID(notice["id"])),
    }
    # The fence row's time is the delete's, as the kept key records it.
    assert [row[2] for row in kept] == [
        fenced[("announcement_deletion", tenant, UUID(notice["id"]))],
        fenced[("message_deletion", tenant, UUID(message["id"]))],
    ]
    # Ids and times only: neither text, nor the sender's key.
    assert len(rows) == 2
    for (row,) in rows:
        assert set(json.loads(row)) == {"kind", "tenant_id", "subject_id", "at", "recorded_at"}
        for secret in ("SYNTHETIC-rao", "tài khoản", sender_key, author_key):
            assert secret not in row

    # The journal outside the database, as the running application keeps it.
    layout = Layout.of(write_app(tmp_path / "payload"), tmp_path / "data")
    layout.data.mkdir(parents=True)
    layout.logs.mkdir()
    journal.rewrite(layout, live)
    written = layout.erasure_journal.read_bytes()
    for secret in ("SYNTHETIC-rao", "tài khoản", sender_key, author_key):
        assert secret.encode("utf-8") not in written

    with restored(r, monkeypatch, archive) as copy:
        # The older copy still holds both, and who read the announcement: its author, who has
        # read what they wrote, and the recruiter.
        assert stored(copy, [message["id"]]) == 1
        with copy.workspace.connect() as db:
            assert db.execute(
                "SELECT (SELECT count(*) FROM cv.center_announcement WHERE id=%(a)s),"
                "(SELECT count(*) FROM cv.center_announcement_read WHERE announcement_id=%(a)s),"
                "(SELECT count(*) FROM cv.privacy_fence)",
                {"a": UUID(notice["id"])},
            ).fetchone() == (1, 2, 0)
        config = copy.workspace.configuration
        outcome = journal.reconcile(
            layout,
            config.port,
            r.workspace.credentials["cv_cluster_admin"],
            full=True,
            database=config.database,
        )
        assert outcome.replayed == {
            **dict.fromkeys(journal.KINDS, 0),
            "message_deletion": 1,
            "announcement_deletion": 1,
        }
        assert outcome.removed == []
        assert stored(copy, [message["id"]]) == 0
        assert page(copy, copy.recruiter, staff)["items"] == []
        with copy.workspace.connect() as db:
            assert db.execute(
                "SELECT (SELECT count(*) FROM cv.center_announcement WHERE id=%(a)s),"
                "(SELECT count(*) FROM cv.center_announcement_read WHERE announcement_id=%(a)s)",
                {"a": UUID(notice["id"])},
            ).fetchone() == (0, 0)
            copied = db.execute(
                "SELECT kind,client_key,deleted_at FROM cv.support_deleted_key "
                "WHERE client_key=ANY(%s) ORDER BY kind",
                ([UUID(sender_key), UUID(author_key)],),
            ).fetchall()
            assert set(journal.stored(db)) == set(live)
        # The deleted keys are kept, with the time of the original delete.
        assert copied == kept
        # The senders' retries of their lost responses do not bring the texts back.
        refusal(
            send(copy, copy.recruiter, staff, body, key=sender_key),
            404,
            "SUPPORT_MESSAGE_NOT_FOUND",
        )
        refusal(announce(copy, title, text, author_key), 404, "ANNOUNCEMENT_NOT_FOUND")
        assert stored(copy, [message["id"]]) == 0
        assert checked(announcements(copy, copy.admin, include_archived="true"))["items"] == []
        # A second start has nothing left to replay.
        again = journal.reconcile(
            layout,
            config.port,
            r.workspace.credentials["cv_cluster_admin"],
            full=True,
            database=config.database,
        )
        assert again.replayed == dict.fromkeys(journal.KINDS, 0)


def test_texts_are_bounded_and_never_edited(recruitment: Recruitment) -> None:
    r = recruitment
    staff = r.recruiter.user
    for body in ("a" * 2001, "chuông\x07", " \n\t ", "ẩn​ký tự"):
        refusal(send(r, r.recruiter, staff, body), 422, "SUPPORT_INPUT_INVALID")
    for title, body in (
        ("a" * 161, "Nội dung"),
        ("Hai\ndòng", "Nội dung"),
        ("Tiêu đề", "a" * 4001),
    ):
        refusal(announce(r, title, body), 422, "ANNOUNCEMENT_INPUT_INVALID")
    message = sent(r, r.recruiter, staff, "a" * 2000)
    notice = checked(announce(r, "Tiêu đề (hư cấu)", "Nội dung"), 201)["announcement"]
    # Even the cluster's superuser, past every grant, cannot edit a message or a title.
    with r.workspace.connect() as db:
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(
                "UPDATE cv.support_message SET body='Sửa (hư cấu)' WHERE id=%s",
                (UUID(message["id"]),),
            )
    with r.workspace.connect() as db:
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(
                "UPDATE cv.center_announcement SET title='Sửa (hư cấu)' WHERE id=%s",
                (UUID(notice["id"]),),
            )
    with r.workspace.connect() as db:
        db.execute("SET LOCAL ROLE cv_guard")
        thread = db.execute(
            "SELECT tenant_id,id FROM cv.support_thread WHERE staff_user_id=%s", (UUID(staff),)
        ).fetchone()
        assert thread is not None
        # The table refuses a control character even from the function owner.
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(
                "INSERT INTO cv.support_message(tenant_id,id,thread_id,seq,author_id,body,"
                "client_key,request_digest) VALUES(%s,%s,%s,99,%s,%s,%s,repeat('0',64))",
                (thread[0], uuid4(), thread[1], UUID(staff), "a\x01b", uuid4()),
            )


def test_functions_and_tables_are_guarded(recruitment: Recruitment) -> None:
    r = recruitment
    with r.workspace.connect() as db:
        functions = db.execute(
            "SELECT p.proname,pg_get_userbyid(p.proowner),p.prosecdef,p.proconfig,"
            "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_probe',p.oid,'EXECUTE') FROM pg_proc p "
            "WHERE p.pronamespace='cv'::regnamespace AND p.proname=ANY(%s) ORDER BY 1",
            (list(ENTRYPOINTS + INTERNAL),),
        ).fetchall()
        tables = db.execute(
            "SELECT c.relname,pg_get_userbyid(c.relowner),c.relrowsecurity,c.relforcerowsecurity,"
            "has_table_privilege('cv_runtime',c.oid,'SELECT,INSERT,UPDATE,DELETE'),"
            "has_table_privilege('cv_public',c.oid,'SELECT,INSERT,UPDATE,DELETE'),"
            "has_table_privilege('cv_probe',c.oid,'SELECT,INSERT,UPDATE,DELETE') "
            "FROM pg_class c WHERE c.relnamespace='cv'::regnamespace AND c.relname=ANY(%s) "
            "ORDER BY 1",
            (list(TABLES),),
        ).fetchall()
        blockers = db.execute(
            "SELECT tgname FROM pg_trigger WHERE tgrelid='cv.support_message'::regclass "
            "AND NOT tgisinternal AND (tgtype & 8)<>0"
        ).fetchall()
        access = db.execute(
            "SELECT pg_get_functiondef('cv.staff_access()'::regprocedure),"
            "pg_get_functiondef('cv.command_begin_v2(text,uuid,cv.digest)'::regprocedure)"
        ).fetchone()
    assert sorted(row[0] for row in functions) == sorted(ENTRYPOINTS + INTERNAL)
    invoker = {"center_announcement_guard_v1", "support_thread_guard_v1"}
    for name, owner, definer, settings, runtime_ok, public_ok, probe_ok in functions:
        assert owner == "cv_guard" and settings and "search_path=pg_catalog, cv" in settings, name
        assert definer is (name not in invoker), name
        assert (runtime_ok, public_ok, probe_ok) == (name in ENTRYPOINTS, False, False), name
    assert [row[0] for row in tables] == sorted(TABLES)
    for name, owner, forced, really, runtime_ok, public_ok, probe_ok in tables:
        assert owner == "cv_migrator" and forced and really, name
        assert not (runtime_ok or public_ok or probe_ok), name
    # Nothing stops a delete of a message: the erasure cascades and an admin's delete.
    assert blockers == []
    assert access is not None
    assert "'support.read','support.write','announcement.read'" in access[0]
    assert "WHEN 'support' THEN 'support.manage'" in access[1]


def test_empty_database_downgrade_and_upgrade(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as w:
        # Fence records of every kind, as a replay writes them for subjects this database
        # does not hold: the downgrade keeps 0059's kinds and drops the two of 0061.
        tenant = uuid4()
        with w.connect() as db:
            head = acl_snapshot(db)
            for kind in ("withdrawal", "message_deletion", "announcement_deletion"):
                db.execute(REPLAY, (kind, tenant, uuid4(), datetime.now(UTC)))
        migrate(w, "downgrade", PREDECESSOR)
        assert migration_revision(w) == PREDECESSOR
        with w.connect() as db:
            assert db.execute(
                "SELECT to_regclass('cv.support_message'),to_regclass('cv.center_announcement'),"
                "has_schema_privilege('cv_guard','cv','CREATE'),"
                "(SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND (left(proname,8)='support_' OR left(proname,12)='announcement'"
                " OR left(proname,20)='center_announcement_'))"
            ).fetchone() == (None, None, False, 0)
            definitions = db.execute(
                "SELECT pg_get_functiondef('cv.staff_access()'::regprocedure),"
                "pg_get_functiondef('cv.command_begin_v2(text,uuid,cv.digest)'::regprocedure),"
                "pg_get_functiondef("
                "'cv.privacy_fence_replay_v1(text,uuid,uuid,timestamptz)'::regprocedure),"
                "(SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                "WHERE conrelid='cv.privacy_fence'::regclass "
                "AND conname='privacy_fence_kind_check')"
            ).fetchone()
            kinds = db.execute(
                "SELECT kind FROM cv.privacy_fence WHERE tenant_id=%s", (tenant,)
            ).fetchall()
        # 0039's permissions, 0040's commands and 0059's fence, as they were.
        assert definitions is not None
        assert "support" not in definitions[0] and "announcement" not in definitions[0]
        assert "support" not in definitions[1] and "announcement" not in definitions[1]
        assert "support" not in definitions[2] and "deletion" not in definitions[2]
        assert "'policy_revocation'" in definitions[2]
        assert "deletion" not in definitions[3] and "'policy_revocation'" in definitions[3]
        assert kinds == [("withdrawal",)]
        migrate(w, "upgrade", HEAD)
        assert migration_revision(w) == HEAD
        with w.connect() as db:
            assert acl_snapshot(db) == head
