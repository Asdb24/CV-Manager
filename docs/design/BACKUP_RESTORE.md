# Backup, restore, privacy fence journal and recover-secrets: design (revision 4, as built)

Worktree read: `claude/backup-restore` at `d7b6e167`. Every file:line in sections 0 to 8 is from
that tree. `[UNVERIFIED]` marks an assumption that had not been checked when the design was
written; section 10 says what the build of PR B settled.
Revision 2 answers critiques A and B; section 8 lists each point and what was done with it.
Revision 3 re-checks revision 2 against the code and fixes what that pass found (section 8.3).
Revision 4 records the owner's answers (section 9) and what PR A and PR B actually built where it
differs from the text above (section 10). **Where the two disagree, section 10 is right.**

## Tóm tắt (tiếng Việt)

- **Sao lưu** chạy được cả khi ứng dụng đang mở. Một giao dịch REPEATABLE READ của `cv_cluster_admin`
  xuất snapshot. `pg_dump --snapshot` dump đúng snapshot đó ra stdout, Python vừa băm vừa ghi thẳng
  vào thư mục đích. Danh sách tệp PDF cần chép cũng đọc từ snapshot đó, chỉ gồm tệp còn phải có
  trên đĩa (bỏ bản chụp đã dọn và tài liệu đã bị cách ly). Mỗi tệp được kiểm SHA-256 lúc chép và
  **đọc lại từ đích** trước khi bản sao lưu được đặt tên thật. Kết quả nằm trong
  `<thư mục chọn>\cv-backup-YYYYMMDD-HHMMSS\` gồm `manifest.json`, `database.dump`, `documents\<khóa>`
  và bản chép nhật ký.
- **Hàng rào riêng tư** có hai bản: bảng `cv.privacy_fence` trong cơ sở dữ liệu (migration 0059, do
  trigger ghi) và tệp `erasure-journal.jsonl` ngoài cơ sở dữ liệu. Mỗi bản ghi chỉ có
  `(loại, tenant, đối tượng, thời điểm)`: loại là xóa ứng viên, rút đồng ý, thu hồi chính sách,
  hoặc (từ migration 0061) quản trị viên xóa một tin nhắn hay một thông báo.
  Không có tên, liên hệ, khóa tệp hay nội dung. Hai bản được hợp lại (lấy hợp, chỉ thêm) dưới một
  khóa tệp, nên mất hoặc hỏng một bản thì dựng lại từ bản kia. Supervisor `LISTEN` thông báo của
  trigger và ghi tệp ngay khi giao dịch xóa commit. `prepare` nào cũng hợp hai bản và áp lại bản ghi
  còn thiếu vào cơ sở dữ liệu trước khi API mở.
- **Khôi phục tại chỗ** chạy khi ứng dụng đóng: người quản trị chọn bản sao lưu trong Cài đặt, ứng
  dụng ghi yêu cầu rồi đóng; lần mở sau, vỏ Tauri chạy `restore` trước khi khởi động runtime. Không
  dựng cụm thứ hai: `pg_restore` vào cơ sở dữ liệu tạm `cv_manager_restore` trong cụm đang có, rồi
  đổi tên hai cơ sở dữ liệu trong một giao dịch. Sau khi đổi, migrate, áp hàng rào, thu hồi mọi
  phiên đăng nhập và kiểm tài liệu chạy trên dữ liệu mới; lỗi thì đổi tên ngược lại. Tệp PDF chỉ
  được chép từ bản sao lưu **sau** khi áp hàng rào, và chỉ những tệp cơ sở dữ liệu mới còn cần, nên
  tệp của người đã bị xóa không bao giờ quay lại ổ dữ liệu. Kho tài liệu sống **không bị ghi gì**
  cho tới khi dữ liệu mới được xác nhận. Tệp `data\restore-state.json` ghi pha; `prepare` đọc nó ngay sau
  khi cụm chạy và **trước** `ensure_roles`. Bản sao lưu của schema mới hơn hay của bản cài khác bị
  từ chối trước khi đụng tới dữ liệu.
- **recover-secrets** chạy khi cụm dừng, đặt verifier SCRAM mới bằng `postgres --single` qua stdin
  rồi niêm phong lại bằng DPAPI. Cũng chạy được khi bí mật đọc được nhưng bị cụm từ chối
  (`SECRETS_REJECTED`). `postgres` được chạy bằng một bản token đã tắt nhóm Administrators, như
  `pg_ctl` và `initdb`, nên chạy được cả trong console nâng quyền.
- **Chia PR:** (A) migration 0059, hàng rào và nhật ký; (B) backup, restore, recover-secrets kèm test
  PostgreSQL thật; (C) vỏ Tauri và màn hình Cài đặt.
- **Quyết định của chủ dự án (09/12/2026, mục 9):** bản sao lưu **không mã hóa**, và kết quả lệnh,
  tệp `README.txt` trong bản sao lưu cùng tài liệu vận hành nói rõ nó chứa dữ liệu cá nhân dạng rõ;
  ứng dụng **không bao giờ tự xóa** bản sao lưu (nhắc xóa bản cũ hơn 30 ngày ở PR C); khôi phục lên
  cụm hỏng là **thủ tục dòng lệnh**, không có nút; chỉ khôi phục **tại chỗ**.
- **Khác thiết kế khi làm (mục 10):** `storage_binding` trong manifest là danh tính kho tài liệu
  đang sống lúc sao lưu (luôn có), không phải dòng `cv.storage_root_binding`; cơ sở dữ liệu tạm được
  cấp lại cả quyền `TEMPORARY` cho `cv_guard` (0013 cấp, bản dump không mang theo); có thêm mã
  `RESTORE_UNFINISHED` cho lỗi ở bước dọn sau khi đã xác nhận; phần dùng chung của `prepare` nằm ở
  `standalone/startup.py`.
- **Hộp thư nội bộ và thông báo chung (migration 0061, mục 1.4a):** bản sao lưu mang theo toàn
  bộ tin nhắn và thông báo dạng rõ. Tin nhắn gắn với một hồ sơ nằm trong phạm vi riêng tư của hồ
  sơ đó, nên xóa ứng viên (kể cả khi phát lại nhật ký sau khôi phục) cũng xóa các tin nhắn ấy.
  Tin nhắn hoặc thông báo do quản trị viên xóa tay cũng vào hàng rào (quyết định của chủ dự án
  ngày 15/12/2026): trong cùng giao dịch xóa có một dòng `message_deletion` hoặc
  `announcement_deletion`, chỉ có mã của dòng đã xóa và thời điểm, không có nội dung. Khôi phục bản
  sao lưu cũ hơn sẽ xóa lại chúng (thông báo xóa cùng danh sách người đã đọc) và giữ khóa gửi của
  người gửi, nên gửi lại yêu cầu cũ cũng bị từ chối. Lần xóa như vậy đầu tiên sau một lần nâng cấp
  cũng làm bản sao trước nâng cấp hết hạn, như một lần xóa ứng viên: phiên bản trước 0061 không
  đọc được hai loại này nên không khôi phục được bản sao đó nữa (mục 3.6).
- **Tên hiển thị và lý do kết thúc phiên (migration 0062, mục 1.4b):** bản sao lưu mang theo tên
  hiển thị và mã băm mật khẩu của nhân viên. Khôi phục bản cũ hơn đưa mật khẩu và tên hiển thị về
  như lúc sao lưu (như mọi thay đổi tài khoản khác), nên mật khẩu đã đặt lại hoặc tự đổi sau thời
  điểm sao lưu phải đặt lại hoặc đổi lại lần nữa. Khôi phục đóng mọi phiên đang mở với lý do `restore`. Hàng rào riêng tư
  không đổi.
- **Gia hạn đồng ý ứng viên (migration 0067, mục 1.4c):** bảng `cv.consent_renewal` gắn với phạm vi
  riêng tư (`ON DELETE CASCADE`), nên xóa ứng viên (kể cả khi phát lại nhật ký sau khôi phục) xóa
  hết các dòng gia hạn cùng phạm vi đó. Gia hạn không vào hàng rào riêng tư: khôi phục bản sao lưu
  trước khi gia hạn giữ hạn đồng ý cũ. Rút lại đồng ý vẫn ghi được khi hồ sơ đã hết hạn (và vào
  hàng rào). Khi phát lại bản ghi `withdrawal` hoặc `erasure`, `cv.privacy_fence_replay_v1` áp dụng
  cho mọi phạm vi của cùng ứng viên (kể cả phạm vi mới tạo sau lần hiệu chỉnh liên hệ) — thu hồi
  mọi phạm vi chưa thu hồi khi phát lại `withdrawal`, hoặc xóa mọi phạm vi cùng tệp chờ xóa khi
  phát lại `erasure` — và trigger ghi thêm các phạm vi đó vào hàng rào; gia hạn đồng ý cũng kiểm
  tra `cv.privacy_fence` cho mọi phạm vi của ứng viên đó nên không thể gia hạn lại sau khi đã rút
  đồng ý.

---

## 0. What the code does today (read first)

| Fact | Where |
| --- | --- |
| The pre-upgrade copy: `pg_dump --format=custom` as `cv_cluster_admin`, with the password in `PGPASSWORD` of the child only. It is written under a `.new` name, checked with `pg_restore --list`, then renamed. `_tool` uses only the exit code: the tool's stdout is discarded and its stderr is kept in reduced form (next row). | `apps/api/src/cv_api/standalone/upgrade.py:66-85`, `:96-159` |
| Tool paths go through `ansi_safe`. The tool's stderr goes to `logs/<tool>.log`, reduced by `standalone/tool_log.py` to the program's own lines (no DETAIL, CONTEXT or statement text; a line is cut at its first quoted value, which becomes `"?"`; after a value or a dropped line only fixed-text lines are kept). | `upgrade.py:73-84`, `standalone/tool_log.py`, `standalone/ansi.py:28-47` |
| The pre-upgrade copy is retired when it is 7 days old or when the last erasure (section 4.4: the erasure requests, and from 0059 the fence, which from 0061 also counts an administrator's delete of a message or an announcement) is at or after its creation. That check runs at prepare, every 60 s, and at shutdown; each pass unseals the owner secret again. | `upgrade.py:181-218`, `standalone/supervisor.py:43,245-266,268-278` |
| `prepare` takes `serving` itself, then: leftovers, secrets, initdb, start, ensure_roles, before_migration, migrate, runtime.write, check_documents, configure, retire, ports. | `standalone/cli.py:95-131` |
| Locks: `serve.lock` and `run.lock`, each a non-blocking `msvcrt` byte lock on a new handle (`LK_NBLCK`). Two locks of the same name in one process therefore refuse each other. | `cli.py:66-92` |
| `layout.state` is `data\state.json` and holds the ports. | `standalone/layout.py:95-97`, `cli.py:60-63` |
| The CLI prints one JSON line and exits 0; on refusal it prints a code on stderr and exits 3; `INTERNAL_ERROR` exits 4. `--from` already exists, and `--mirror` is a suppressed test-only flag. | `cli.py:223-270` |
| The cluster lives at `data/pg`. `initdb` writes `data/pg.new`, then renames it. | `standalone/cluster.py:33-47,93-124,154-175` |
| `ensure_roles` creates missing roles, grants `cv_guard` to `cv_migrator` with INHERIT, **creates `cv_manager` when it is missing**, and repeats `REVOKE ALL … FROM PUBLIC` and `GRANT CONNECT … TO cv_migrator, cv_runtime` on every run. | `cluster.py:215-246` |
| Secrets: `owner.secret` holds `{cluster_admin, migrator}` and `runtime.secret` holds `{runtime}`; DPAPI-sealed, written through `.new` then a rename. Missing or unreadable files raise `SECRETS_UNREADABLE`; if the cluster exists without them, `SECRETS_MISSING`. | `standalone/secrets.py:25-27,80-100,103-130` |
| `candidate_erase_v1` inserts an `erasure_request` per scope, the `erasure_file` rows, an `erasure_context`, deletes the `privacy_scope` (cascade), and sets the status. | `apps/api/migrations/versions/0058_candidate_erasure.sql:183-220` |
| `erasure_request.scope_id` is `ON DELETE SET NULL`, so after an erasure the database no longer knows which scope it was. | `0001_core.sql:311-323` |
| Consent withdrawal sets `privacy_scope.revoked_at` on the current scope; a contact correction sets it on the old scope and moves `current_scope_id` to a new one in the same transaction. Access checks and the due list read `revoked_at`. | `0040_staff_role_business.sql:787-799`; `0058…sql:116-118,170-177` |
| `scope_policy_check` runs on every UPDATE of `privacy_scope`: the pinned policies must be live, only `revoked_at`/`candidate_id` may change, and a set `revoked_at` never changes again. | `0001_core.sql:450-472` |
| `cv.policy_revocation(tenant_id, policy_id, revoked_at, actor_id, reason)` makes a policy not live (`policy_live`). It is insert-only. | `0001_core.sql:53-58,357-371,437` |
| History tables refuse DELETE unless `current_user='cv_guard'` and a `requested` erasure_request exists for the scope. `cv_guard` has a `USING(true)` policy on every table. | `0001_core.sql:386-391,425` |
| Final checks apply only when `session_user='cv_runtime'`. | `0058…sql:47-60`, `0040…sql:1456-1461`, `0013…sql:193-208` |
| Migrations alter tables as the migration owner, then `GRANT CREATE … ; SET ROLE cv_guard` for functions, then `RESET ROLE` before `CREATE TRIGGER`. | `0010_final_command_authority.sql:1-5,40-47`; `0043_document_storage.sql:900-904` |
| `pg_trgm` lives in schema `cv_ext`, created by the migrator. | `0046_search_indexes.sql:4-6` |
| Document store: `documents/standalone-<sha256(realm_key)>/{staging,objects}`, object named `key.hex`, a binding of marker, path and NTFS identities pinned in `cv.storage_root_binding`. A recreated folder fails the binding. | `packages/foundation/src/cv_foundation/document_storage.py:121,136-185,199-269`; `0043…sql:92-103`; `apps/api/src/cv_api/documents.py:128-145` |
| A second process may open the store: the namespace `.lock` is taken only at initialization and for mutating operations, non-blocking, and raises `STORAGE_BUSY` when held. Readers open with READ\|DELETE sharing; cleanup opens with write access. | `document_storage.py:155-192`; `document_storage_fs.py:37,233-250,512-525` |
| A file is published into `objects/` before `storage_finalize_v1` commits. | `documents.py:321-343` |
| A finalized **snapshot copy** (`purpose='snapshot'`) is cleaned by maintenance when it expires or its scope loses consent: the file is deleted and a `storage_cleanup` row is added, while the intent stays `finalized`. | `0043…sql:798-812,845-849,880-884`; `documents.py:600-623` |
| A file that fails its check on read is quarantined: `storage_invalidated_at` is set and the intent stays `finalized`. `storage_removed_at` (staff removal) is reversible and keeps the file. | `documents.py:417-425,455-467,499-510,545-570`; `0043…sql:25-47,727` |
| `file_intent` rows without a storage instance are allowed (legacy shape). | `0043…sql:25-31` |
| `cv.digest` is 64 lowercase hex. `object_key` is `gen_random_uuid()`. | `0001_core.sql:8`; `0043…sql:529` |
| `SCHEMA_REVISION = "0074_settled_work"` (it was `0058_candidate_erasure` when this table was written); the API refuses another revision. | `packages/foundation/src/cv_foundation/database.py:20`; `apps/api/src/cv_api/erasure.py:68-78` |
| `release.json` holds exactly `{manifest_version, release_kind, owner}`; `ReleaseManifest` is a closed model (`extra="forbid"`) and is part of the API settings. | `infra/config/release-installed.json`; `packages/foundation/src/cv_foundation/settings.py:24-26,356-366`; `standalone/runtime.py:167` |
| `realm_key` is the template constant `"local-workspace"`; only `instance_id` and the storage binding tell installations apart. | `infra/config/standalone.json:3` |
| `windows_privacy.private(dir)` says whether the access list names this account only; it returns False when there is no list at all. | `packages/foundation/src/cv_foundation/windows_privacy.py:120,176-200` |
| Shell: the `Models` job runner (one child, progress events, done event, cancel = kill). `paths_for` answers only the `app` window. The runtime is a `OnceLock<Arc<Runtime>>`, started once in `supervise`, which runs inside the Tauri `setup` hook (the main thread); `Runtime::start` only spawns the child and returns. The splash is the static `public/splash.html`. The shell puts itself in a `KILL_ON_JOB_CLOSE` job without breakaway, so a relaunched copy would die with it. | `apps/desktop/src-tauri/src/models.rs:22-163`; `main.rs:22-40,192-262,277-290`; `runtime.rs:138-167`; `apps/desktop/public/splash.html`; `native.rs:113-136` |
| `runtime.check_documents` only opens the store (folder, ACL, drive checks). The storage binding is compared with the database by the API, lazily, at the first document request (`storage_bind_root_v1` / `storage_use_root_v1`). | `standalone/runtime.py:56-72`; `documents.py:125-145` |
| The store's probe answers `FileProbe.VALID` or `MISSING` (integrity errors raise). The store has no method that lists its objects. | `document_storage.py:29-31,34-65,488-489` |
| The supervisor's `_retire_copy` returns at once when there is no pre-upgrade copy, and unseals the owner secret on every call. Its main loop blocks on one event queue fed by reader threads (`_forward`). | `supervisor.py:57-64,183-191,231-266` |
| The cluster is initialised with `--locale=C`, so server messages are in English. | `cluster.py:109-117` |
| `failure_text` maps codes to Vietnamese. | `apps/desktop/src-tauri/src/runtime.rs:282-320` |
| Admin-only panels in Settings for `standalone` with a shell; the models commands have no server-side admin check. | `apps/desktop/src/main.tsx:331-337` |
| PACKAGING section 6: the Windows account is the trust boundary; DPAPI does not protect against software running as that account. | `docs/architecture/PACKAGING.md:171-201` |
| Test harness: `Installation.run(command)` takes no extra argument, passes `stdin=DEVNULL`, and parses the whole stdout as one JSON. | `tests/standalone/standalone_fixture.py:58-74` |
| The 0058 commit also touched `contracts/migration-state-28-erasure.json`, `contracts/migration-chain.json`, the `HEAD` pins in four `tests/auth` files, `scripts/tasks.mjs` and `.github/workflows/ci.yml` (node test list). | `git show --stat 27c65dcc` |

---

## 1. Data shapes

### 1.1 Files in the data folder (new)

```text
<data>\
  erasure-journal.jsonl              the privacy fence journal (section 1.3)
  erasure-journal.lock               taken around every read-then-write of the journal
  erasure-journal.damaged-<time>.jsonl  a damaged journal set aside by the repair (latest 3 kept)
  backup.lock                        held by backup and restore (one at a time)
  restore-request.json               written by `restore --request`; consumed by `restore --pending`
  restore-state.json                 the restore phase (section 1.6); outside restore\ on purpose
  restore\                           only while a restore runs or is recovered
    database.dump                    verified copy of the backup's dump (ANSI-safe path)
    restore.list                     the pg_restore list without the cv_ext/pg_trgm entries
    documents\<32 hex>               verified copies of objects the restored database still needs
                                     (after the replay) and the live store lacks
```

Databases in the one cluster: `cv_manager` (live), `cv_manager_restore` (being built),
`cv_manager_previous` (the old data, until the new data is confirmed).

`Layout` gains `erasure_journal`, `journal_lock`, `backup_lock`, `restore_request`, `restore_state`,
`restore_work`. None is created by `ensure`; all inherit the private ACL of the data root
(`layout.py:109-137`).

### 1.2 Backup folder and `manifest.json`

```text
<chosen folder>\cv-backup-20261209-153012\        local time in the name
  manifest.json
  database.dump                pg_dump --format=custom (as cv_cluster_admin), streamed
  documents\<32 hex>           one file per required object; flat; the name is the object key
  erasure-journal.jsonl        the journal as it stood when the backup finished
```

While it is being written the folder is `cv-backup-….partial\`, with a marker file
`.cv-backup-partial`. Only a folder carrying that marker is ever removed by a later backup.

```json
{
  "format": "cv-manager-backup/1",
  "created": "2026-12-09T08:30:12.123456+00:00",
  "release": {"manifest_version": "0.1.0", "release_kind": "installed", "owner": "native-release"},
  "schema_revision": "0059_privacy_fence",
  "postgresql_major": "18",
  "installation": {"instance_id": "8d3c…-uuid", "storage_binding": "64-hex or null"},
  "database": {"file": "database.dump", "bytes": 1234567, "sha256": "64-hex", "database_bytes": 45678901},
  "documents": {
    "count": 2, "bytes": 812345,
    "files": [{"key": "3f2a…32hex", "bytes": 401234, "sha256": "64-hex"}],
    "absent": [{"key": "…32hex", "reason": "erased|cleaned|invalidated"}],
    "quarantined": 1
  },
  "erasure_journal": {"file": "erasure-journal.jsonl", "records": 7, "bytes": 2100, "sha256": "64-hex"},
  "protected": true
}
```

- `schema_revision`, `instance_id` (`cv.auth_installation`), `storage_binding`
  (`cv.storage_root_binding.root_identity`, null before the first document) and `database_bytes`
  (`pg_database_size`) are read in the snapshot.
- No `app_version`: `ReleaseManifest` is closed (`settings.py:26,356-366`) and adding a field to
  release.json would stop the API. `release` is copied as it is; only `schema_revision` decides
  compatibility. The UI shows the backup's date and schema.
- `files[].sha256` is the database's `content_digest`; the copy is checked against it while it is
  read and again when it is read back from the destination.
- `absent` lists objects that the snapshot listed but that were legitimately gone by the time they
  were copied (section 2 step 10). Restore does not require them.
- `quarantined` counts finalized intents with `storage_invalidated_at` set; they are not copied and
  not required (their file is already known to be bad).
- `protected` is `windows_privacy.private(folder)` after `protect_directory` (False on FAT/exFAT,
  where there is no access list). The UI warns when it is False.
- Nothing is encrypted. See section 7, Q1, and section 9: the owner decided against
  encryption in this round. The folder also holds `README.txt` (section 10, item 2).
- As built, `storage_binding` is the live store's `root_binding()` at backup time, never null;
  see section 10, item 1.

### 1.3 Journal record (`erasure-journal.jsonl`)

One JSON object per line, UTF-8, `\n`-terminated, exactly these fields:

```json
{"v":1,"kind":"erasure","tenant":"uuid","subject":"uuid","at":"2026-12-09T08:31:00.5+00:00"}
```

| `kind` | `subject` | `at` | Replay |
| --- | --- | --- | --- |
| `erasure` | the erased privacy scope | `erasure_request.requested_at` | erase the scope if present (as `candidate_erase_v1` does for one scope) |
| `withdrawal` | the scope whose consent was withdrawn | `privacy_scope.revoked_at` | set `revoked_at` if it is NULL |
| `policy_revocation` | the revoked policy version | `policy_revocation.revoked_at` | insert the revocation if absent |
| `message_deletion` (0061) | the message an administrator deleted (`support_message.id`) | `support_deleted_key.deleted_at` | delete the message if present and keep its sender's key in `support_deleted_key` |
| `announcement_deletion` (0061) | the announcement an administrator deleted (`center_announcement.id`) | `support_deleted_key.deleted_at` | delete the announcement and its read receipts if present and keep its author's key |

- **Key** = `(kind, tenant, subject)`. Records are deduplicated by key; the union of two journals
  is the union of their keys. There is no `seq`, no hash chain and no `objects` list:
  - the chain was no security boundary (anything running as this account can rewrite the file), and
    the database copy (`cv.privacy_fence`) now detects and repairs a lost or truncated file;
  - object keys are derived at replay from `file_intent` of the database being replayed, and the
    backup's own check (section 2 step 10) reads the database.
- `at` is kept so that the UI can count "changes after this backup", so a replayed erasure carries
  its original time (it feeds `upgrade.outdated`, `upgrade.py:181-186`), and so a replayed
  withdrawal keeps the time consent actually ended.

**What the journal is, in data-protection terms.** It holds no name, contact, document content,
object key, position title, candidate id or actor id. It is still **minimal pseudonymous data**,
not "non-personal": `tenant` and `subject` are random UUIDs that identify a real person when they
are joined with any older backup that still holds that scope (GDPR Recital 26; Nghị định 13/2023
and the 2025 Personal Data Protection Law treat data that identifies a person when combined with
other information as personal data). It is kept for one purpose, to carry out erasures and
withdrawals against copies made earlier, and for as long as such copies may exist. It also tells a
reader how many erasures, withdrawals and revocations happened and when; PACKAGING section 11 and
the Settings disclosure say so. Keyed hashing was rejected: whoever holds a backup holds the same
ids, so it would hide nothing from the one reader who matters.

### 1.4 Migration `0059_privacy_fence` (additive)

Files: `apps/api/migrations/versions/0059_privacy_fence.{py,sql,_down.sql}`,
`down_revision = "0058_candidate_erasure"`; `SCHEMA_REVISION` moves to `"0059_privacy_fence"`
(`database.py:20`). Order follows `0010…sql:1-5,40-47`: table changes as the migration owner,
backfill and functions as `cv_guard`, triggers after `RESET ROLE`.

```sql
-- 1. As the migration owner.
ALTER TABLE cv.erasure_request ADD COLUMN replayed_at timestamptz;
CREATE TABLE cv.privacy_fence (
 kind text NOT NULL CHECK (kind IN ('erasure','withdrawal','policy_revocation')),
 tenant_id uuid NOT NULL, subject_id uuid NOT NULL, at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (kind, tenant_id, subject_id));          -- no FK: it must outlive its subject
ALTER TABLE cv.privacy_fence ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.privacy_fence TO cv_guard USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON cv.privacy_fence TO cv_guard;  -- nothing for cv_runtime/cv_public/cv_probe

-- 2. Backfill and functions as cv_guard. The backfill runs as cv_guard so that FORCE RLS on
-- privacy_scope, candidate_profile_v2 and privacy_fence admits it through the `guard` policies
-- (0001_core.sql:425, 0040…sql:88-91) without relying on the migrator's inherited membership.
GRANT CREATE ON SCHEMA cv TO cv_guard; SET ROLE cv_guard;
-- What the database still knows (erasures made before 0059 left no scope id behind; no backup
-- made by this feature can contain those scopes, see the note below).
INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
 SELECT 'withdrawal',s.tenant_id,s.id,s.revoked_at FROM cv.privacy_scope s
 WHERE s.revoked_at IS NOT NULL AND EXISTS (SELECT 1 FROM cv.candidate_profile_v2 p
  WHERE (p.tenant_id,p.current_scope_id)=(s.tenant_id,s.id));
INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
 SELECT 'policy_revocation',tenant_id,policy_id,revoked_at FROM cv.policy_revocation;

CREATE FUNCTION cv.privacy_fence_erasure_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF NEW.scope_id IS NOT NULL THEN
  INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
  VALUES('erasure',NEW.tenant_id,NEW.scope_id,NEW.requested_at) ON CONFLICT DO NOTHING;
  PERFORM pg_notify('cv_privacy_fence','');            -- delivered at commit only
 END IF;
 RETURN NULL;
END $$;

-- Deferred: a correction also sets revoked_at, but moves current_scope_id away in the same
-- transaction. Only a scope that is still some profile's current scope at commit was withdrawn.
CREATE FUNCTION cv.privacy_fence_withdrawal_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM cv.privacy_scope s JOIN cv.candidate_profile_v2 p
   ON (p.tenant_id,p.current_scope_id)=(s.tenant_id,s.id)
   WHERE (s.tenant_id,s.id)=(NEW.tenant_id,NEW.id) AND s.revoked_at IS NOT NULL) THEN
  INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
  VALUES('withdrawal',NEW.tenant_id,NEW.id,NEW.revoked_at) ON CONFLICT DO NOTHING;
  PERFORM pg_notify('cv_privacy_fence','');
 END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION cv.privacy_fence_policy_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
 VALUES('policy_revocation',NEW.tenant_id,NEW.policy_id,NEW.revoked_at) ON CONFLICT DO NOTHING;
 PERFORM pg_notify('cv_privacy_fence','');
 RETURN NULL;
END $$;

-- Re-apply one journal record to this database. The cluster superuser only.
-- Returns the object keys to remove from the store (erasure only), or '[]'.
CREATE FUNCTION cv.privacy_fence_replay_v1(k text, t uuid, subject uuid, instant timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor uuid; request uuid; keys jsonb:='[]'; s cv.privacy_scope;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=session_user AND rolsuper) THEN
  RAISE EXCEPTION 'ERASURE_REPLAY_DENIED' USING ERRCODE='42501'; END IF;
 IF k IS NULL OR k NOT IN ('erasure','withdrawal','policy_revocation')
  OR t IS NULL OR subject IS NULL OR instant IS NULL OR NOT isfinite(instant) THEN
  RAISE EXCEPTION 'ERASURE_REPLAY_INVALID' USING ERRCODE='22023'; END IF;
 -- The fence row first, even when the subject is absent here: the database must keep the
 -- record after this file is lost (critique A2).
 INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at) VALUES(k,t,subject,instant)
  ON CONFLICT DO NOTHING;
 IF k='policy_revocation' THEN
  IF EXISTS(SELECT 1 FROM cv.policy_version WHERE (tenant_id,id)=(t,subject)) THEN
   SELECT user_id INTO actor FROM cv.membership WHERE tenant_id=t AND role='admin'
    ORDER BY active DESC,user_id LIMIT 1;
   IF actor IS NULL THEN RAISE EXCEPTION 'ERASURE_REPLAY_NO_ADMIN' USING ERRCODE='P1963'; END IF;
   INSERT INTO cv.policy_revocation VALUES(t,subject,instant,actor,'restore-replay')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN keys;
 END IF;
 SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(t,subject) FOR UPDATE;
 IF NOT FOUND THEN RETURN keys; END IF;                       -- already gone here
 IF k='withdrawal' THEN
  -- A scope whose pinned policies are no longer live cannot be updated (scope_policy_check)
  -- and cannot be opened either; it is already on the due list.
  IF s.revoked_at IS NULL AND cv.authority_policies_live(t,to_jsonb(s),clock_timestamp()) THEN
   UPDATE cv.privacy_scope SET revoked_at=instant WHERE (tenant_id,id)=(t,subject);
  END IF;
  RETURN keys;
 END IF;
 SELECT user_id INTO actor FROM cv.membership WHERE tenant_id=t AND role='admin'
  ORDER BY active DESC,user_id LIMIT 1;
 IF actor IS NULL THEN RAISE EXCEPTION 'ERASURE_REPLAY_NO_ADMIN' USING ERRCODE='P1963'; END IF;
 request:=gen_random_uuid();
 INSERT INTO cv.erasure_request(tenant_id,id,scope_id,actor_id,status,requested_at,replayed_at)
 VALUES(t,request,subject,actor,'requested',instant,clock_timestamp());
 INSERT INTO cv.erasure_file SELECT t,request,object_key,NULL FROM cv.file_intent
  WHERE (tenant_id,scope_id)=(t,subject);                    -- as candidate_erase_v1 (0058…sql:204-205)
 SELECT coalesce(jsonb_agg(replace(object_key::text,'-','')),'[]') INTO keys
  FROM cv.erasure_file WHERE (tenant_id,request_id)=(t,request);
 INSERT INTO cv.erasure_context VALUES(pg_backend_pid(),pg_current_xact_id(),t,subject)
  ON CONFLICT(backend_pid) DO UPDATE SET transaction_id=excluded.transaction_id,
  tenant_id=excluded.tenant_id,scope_id=excluded.scope_id;
 DELETE FROM cv.privacy_scope WHERE (tenant_id,id)=(t,subject);
 UPDATE cv.erasure_request SET status=CASE WHEN jsonb_array_length(keys)>0
  THEN 'files_pending' ELSE 'database_purged' END WHERE (tenant_id,id)=(t,request);
 DELETE FROM cv.erasure_context WHERE backend_pid=pg_backend_pid();
 RETURN keys;
END $$;

REVOKE ALL ON FUNCTION cv.privacy_fence_replay_v1(text,uuid,uuid,timestamptz),
 cv.privacy_fence_erasure_v1(),cv.privacy_fence_withdrawal_v1(),cv.privacy_fence_policy_v1()
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
RESET ROLE;

-- 3. Triggers after RESET ROLE.
CREATE TRIGGER privacy_fence_erasure AFTER INSERT ON cv.erasure_request
 FOR EACH ROW EXECUTE FUNCTION cv.privacy_fence_erasure_v1();
CREATE CONSTRAINT TRIGGER privacy_fence_withdrawal AFTER UPDATE OF revoked_at ON cv.privacy_scope
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
 WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
 EXECUTE FUNCTION cv.privacy_fence_withdrawal_v1();
CREATE TRIGGER privacy_fence_policy AFTER INSERT ON cv.policy_revocation
 FOR EACH ROW EXECUTE FUNCTION cv.privacy_fence_policy_v1();
-- 4.
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
```

- No `erased_scope_id` column any more: `cv.privacy_fence` keeps the scope id after
  `ON DELETE SET NULL` clears `erasure_request.scope_id`.
- `pg_dump` puts `CREATE TRIGGER` in the post-data section, so none of these triggers (nor the
  existing ones) fire while `pg_restore` loads table data; the restored `privacy_fence` rows are
  exactly the backup's.
- The replay checks its arguments before it writes anything; `ERASURE_REPLAY_INVALID` is raised
  for an unknown kind, a NULL or a non-finite time (the journal reader has already refused such a
  line, so this is a second fence, not the first).
- Erasures before 0059: their scope ids are gone from the database, so they cannot be backfilled.
  This leaves no gap: backups exist only from 0059 on, and they were taken after those erasures;
  the pre-upgrade copy made on the way to 0059 is also later than them.
- The `storage_tag_erasure` trigger (`0043…sql:766-773,903-904`) tags the replayed `erasure_file`
  rows, so the API's maintenance later finds the files gone and marks the request `verified`.
- `storage_require_candidate_erasure` and `erasure_policy_pin` depend only on the pinned policy,
  so a replay passes them as the original erasure did; if not, the start stops (DAT-007).
  `immutable_row` lets `cv_guard` delete history rows because a `requested` request exists
  (`0001_core.sql:385-392`). An explicit `requested_at` is accepted (a default, no trigger,
  `0001_core.sql:314`).
- `[UNVERIFIED]` that `contact` correction and `withdraw` are the only writers of `revoked_at`
  in live code (`0036_candidate_consent.sql:479,491` are the earlier versions of the same two
  operations); test A5 covers both. A revocation of a scope that is no candidate's current scope
  (an intake scope) is not fenced; that limit is documented.
- Down: drop the three triggers, the four functions, the table, and the column.
- PR A also adds `contracts/migration-state-29-privacy-fence.json`, a `contracts/migration-chain.json`
  entry, and moves the `HEAD` pins in `tests/auth/test_screening.py`, `test_fairness_check.py`,
  `test_integrity_signals.py`, `test_screening_rescore.py` (and checks
  `tests/python/test_standalone_upgrade.py:21`), as the 0058 commit did.

### 1.4a Migration `0061_staff_chat`: messages and announcements in a backup

Migration 0061 adds the message box between staff and the administrator and the centre's
announcements: `cv.support_thread`, `cv.support_message`, `cv.support_thread_read`,
`cv.center_announcement`, `cv.center_announcement_read` and `cv.support_deleted_key` (the
sender's idempotency key of a deleted message or announcement, no text). Backup and restore carry
them like every other table; the privacy fence and the journal gain two kinds for an
administrator's delete (the owner's decision of 15/12/2026):

- `pg_dump` carries the six tables like every other `cv` table, and `restore` loads them with
  the rest. The fingerprint comparison in `tests/standalone/backup_workspace.py` (owners, access
  lists, row security, definer rights) covers the new tables and functions without a change.
- **Erasure.** A message that points at an application is stored in that application's privacy
  scope (`scope_id`, `application_id`, both foreign keys `ON DELETE CASCADE`). Every erasure path
  deletes the scope: `cv.erase_scope`, `cv.candidate_erase_v1` (0058) and an `erasure` replay of
  `cv.privacy_fence_replay_v1` (0059). The cascade then removes the message, so replaying the
  journal after a restore removes such messages from the older copy too, with no new journal kind.
- A `withdrawal` or `policy_revocation` replay only closes the scope or the policy; the message
  stays, and a reader who can no longer open the application it points at sees only that it is
  unavailable (no id, no candidate name).
- **Not encrypted.** Backups are not encrypted (the owner's decision of 09/12/2026, section 9),
  so a backup holds the text of every message and announcement, as it holds the CVs.
- **Admin deletes are fenced.** An administrator may delete a message
  (`cv.support_message_delete_v1`) or an announcement (`cv.announcement_delete_v1`). In the same
  transaction the deletion leaves an `audit_event` (who, the action, the record id; no text),
  keeps the sender's idempotency key in `cv.support_deleted_key`, writes a `privacy_fence` row of
  kind `message_deletion` or `announcement_deletion` (subject: the deleted row's id; `at`: the
  time of the deletion, the same as `support_deleted_key.deleted_at`; no text, no key) and
  notifies `cv_privacy_fence`, so the running application writes the journal line at once. 0061
  widens `privacy_fence_kind_check` and replaces `cv.privacy_fence_replay_v1` with 0059's body
  plus the two kinds; its down migration deletes the rows of the two kinds and puts back 0059's
  check and body.
- **Replay.** Restoring a copy made before the deletion replays the record: the row is deleted
  again if the copy holds it (an announcement with its read receipts, by the foreign key's
  cascade), and the sender's key is written to `cv.support_deleted_key` with the original time,
  so a retry of the original request (a lost response) is refused in the restored data too. A
  row the copy does not hold leaves the fence row only. The two kinds are replayed first
  (`journal.REPLAY_ORDER`): an erasure's cascade would otherwise remove a message pointing at the
  erased application without keeping its sender's key.
- **Limit.** A copy made before the message was sent holds neither the message nor its key, and
  the fence row names the message id only. A retry of that send arriving after such a restore
  (every session is ended by the restore, so only after signing in again) would store the text
  as a new message.
- **Settings.** `backup-inspect` counts the deletions made after a backup with the other kinds
  (`changes_after.message_deletion`, `changes_after.announcement_deletion`), and the panel names
  them among what a restore does again.
- **Free text is not searched.** Erasure finds a message only through its application
  reference. A message that names a candidate in its text without pointing at the application
  is not removed by that candidate's erasure; the administrator deletes it by hand.

### 1.4b Migration `0062_staff_sessions` (and `0064_password_change`): display names, session end reasons, password reset and self-service change

Migration 0062 adds `cv.staff_user.display_name` (optional; NULL shows the login name) and
`cv.staff_session.end_reason` (`logout`, `revoked`, `password_reset`, `account_changed`,
`replaced`, `restore`; NULL while a session is live or merely expired), and lets an administrator
reset another account's password, list its sessions and end them. Migration `0064_password_change`
adds `cv.staff_user.password_change_required`, extends `end_reason` with `password_change`, and
adds self-service password change (`POST /auth/v1/password`). Nothing about backups changes in the
code:

- `pg_dump` carries these columns (`display_name`, `end_reason`, `password_change_required`) and
  `restore` loads them. The fingerprint comparison in `tests/standalone/backup_workspace.py` covers
  the replaced and new functions without a change.
- Receipts of the new operations (`staff-password-reset`, `staff-sessions-revoke`, and
  `staff-password-change` from 0064) are rows of `cv.auth_command`, excluded from backups with the
  rest (`backup.COMMAND_RECEIPTS`). Their audit rows (`cv.auth_audit`) hold the actor, the action
  (`staff-password-reset`, `staff-sessions-revoke`, `staff-password-change`) and the account id,
  never the password.
- **Restore brings back the old hashes and names.** A copy made before a password reset or a
  self-service password change holds the earlier password hash; restoring it makes the earlier
  password valid again, as it already undoes every account change made after the backup. Redo any
  reset or self-service change made after the backup date. This is not fenced: the privacy fence and
  the journal are unchanged (the owner's decision of 15/12/2026). The `staff-password-reset` and
  `staff-password-change` audit rows are replaced by the backup's own, so after a restore the
  application cannot list the accounts reset or self-changed after the backup; the admin notes
  them before restoring. The restore panel, the native confirmation (`RESTORE_CONFIRM` in
  `src-tauri/src/backups.rs`) and the message after a restore (`RESTORED`) say that old passwords
  (including passwords reset or self-changed because they leaked) become valid again. Listing those
  accounts in the confirmation (audit rows newer than the backup's `created`, read from the live
  database) is left for later.
- Step 3 of section 3.4 now records `end_reason='restore'` on every session it ends. The column
  exists by then: `_prove` opens the database through `startup.open_database`, which migrates to
  the head, and a backup newer than the application is refused.
- **Not encrypted.** A backup holds display names and password hashes (Argon2id), like the rest
  of the account data.

### 1.4c Migration `0067_consent_renewal`: consent renewal ledger, cross-scope fence replay and screening run consent dates

Migration 0067 adds the append-only table `cv.consent_renewal`, allows `cv.scope_policy_check` to
extend `cv.privacy_scope.consent_expires_at` only when a matching ledger row exists, adds
`cv.candidate_consent_renew_v1`, widens `cv.candidate_change_v2` action with `renew`, lets
`cv.candidate_write_base_v2` record a withdrawal on an expired scope, updates
`cv.privacy_fence_replay_v1` for cross-scope withdrawals and erasures, adds revision-checked
`cv.candidate_erase_v2` (with `revision` in `cv.erasure_due_v1`), and adds
`cv.screening_consent_v1`. The journal file format and backup/restore flow do not change:

- `pg_dump` carries `cv.consent_renewal` with the rest of schema `cv`, and `restore` loads it.
- **Erasure and replay across scopes.** `cv.consent_renewal` references
  `cv.privacy_scope(tenant_id, id) ON DELETE CASCADE` and uses `cv.immutable_row()`, so erasing a
  candidate (`cv.candidate_erase_v2`) or replaying an `erasure` fence record removes every renewal
  row with its scope. When replaying an `erasure` record, `cv.privacy_fence_replay_v1` loops over
  every `cv.privacy_scope` of the same `candidate_id` (as `cv.candidate_erase_v2` does), creating
  an `erasure_request` with the original `requested_at` and `replayed_at`, copying its
  `erasure_file` rows, deleting each scope, setting each request's status from its own removed
  files, and returning the combined list of pending file keys. If a pre-correction copy `B0` is
  restored and erased (fencing only `S1`), and a post-correction copy `B1` (with `S2` current) is
  then restored, replaying `erasure(S1)` erases both `S1` and `S2`, returns the pending file keys
  from both, and the insert trigger on `cv.erasure_request` fences `S2` too; a later replay of
  `erasure(S1)` or `erasure(S2)` finds no scope left and returns `[]`.
- **Withdrawal and replay across scopes.** A renewal keeps the same `privacy_scope.id` and
  `privacy_epoch`, and is not fenced: restoring a copy made before a renewal leaves the earlier
  `consent_expires_at`. Withdrawing consent also works on an expired scope, setting `revoked_at`
  and writing the `withdrawal` fence record so the scope cannot later be renewed. When replaying
  a `withdrawal` record, `cv.privacy_fence_replay_v1` revokes every unrevoked scope of the same
  `candidate_id` (not only the subject scope): if a copy `B0` made before a contact correction is
  restored, withdrawn (fencing only `S1`), and a post-correction copy `B1` (with `S2` current) is
  then restored, replaying `withdrawal(S1)` also sets `revoked_at` on `S2` and triggers fencing
  `S2`. Because a database already restored under the older replay still has `withdrawal(S1)` in
  `cv.privacy_fence` without `S2.revoked_at`, both `cv.candidate_consent_renew_v1` and
  `cv.candidate_record_v2` (`can_renew`) also refuse renewal whenever any scope of the candidate
  has a `withdrawal` row in `cv.privacy_fence` (`CANDIDATE_CONSENT_WITHDRAWN`, 409). A contact
  correction alone writes no fence row and remains renewable.

### 1.4d Migration `0071_visible_work`: replaying an erasure under another policy

`cv.storage_require_candidate_erasure_v1` refuses an erasure whose erasure policy does not allow
one. It now applies to an erasure asked for in the application only: a replayed one
(`replayed_at` set, by `cv.privacy_fence_replay_v1` alone) was allowed when it was asked for. A
candidate whose current scope had since been pinned to a policy without `candidate_erasure_allowed`
made the whole restore fail with `ERASURE_POLICY_REQUIRED`. A restore upgrades the copy before it
replays the journal, so a backup that failed for this reason can be restored now.

### 1.5 CLI (`python -m cv_api.standalone …`)

| Command | Arguments | Locks | Output |
| --- | --- | --- | --- |
| `backup` | `--to DIR` | `backup.lock`; also `run.lock` when the app is closed (then it starts and stops the cluster itself). Refuses `RESTORE_PENDING`. | progress events, then the final line |
| `backup-inspect` | `--from DIR` (a backup folder or a parent of several) `[--verify]` `[--pre-upgrade]` | none (read-only) | the final line |
| `restore --request` | `--from DIR` or `--pre-upgrade`; `[--accept-unsynced-journal]` | `backup.lock` | quick read-only checks while the app may be running (section 3.1, "request"), writes `restore-request.json`, prints `{"requested":…}` |
| `restore` | `--pending`, or `--from DIR` / `--pre-upgrade` directly; `[--accept-unsynced-journal]` | `run.lock`, `serve.lock`, `backup.lock` | progress events, then the final line |
| `recover-secrets` | — | `run.lock`, `serve.lock` | the final line |

- `--to` is a new `Path` argument. `--from` exists already (`dest="source_folder"`).
- No admin proof. The CLI is run by the Windows account, which PACKAGING section 6 names as the
  trust boundary; the Settings panel is shown to admins only, like `ModelsPanel`
  (`main.tsx:335-337`); and `session.ts` keeps the token private on purpose.
- Test-only, `argparse.SUPPRESS` like `--mirror` (`cli.py:246-247`): `--fail-at POINT` calls
  `os._exit(9)` at a named point; `--damage-after-write` flips one byte of `database.dump` in
  `.partial` after it is written, to prove the read-back. As built the points are `dumped` and
  `written` (backup), `staged`, `swapped` and `confirmed` (restore), `sealed` (recover-secrets).

Progress events follow the `models` convention (`models.py:74`; `models.rs:102-110`).

```json
{"event":"progress","stage":"journal"}
{"event":"progress","stage":"database"}
{"event":"progress","stage":"documents","done":12,"total":340}
{"event":"progress","stage":"verify","done":3,"total":343}
{"backup":{"folder":"E:\\Sao lưu\\cv-backup-20261209-153012","created":"…","schema":"0059_privacy_fence","documents":340,"bytes":91234567,"protected":true}}
```

Restore stages: `verify`, `journal`, `copy`, `database`, `swap`, `migrate`, `replay`, `check`,
`documents`, `cleanup`. The final line:

```json
{"restored":{"created":"…","schema_from":"0059_privacy_fence","schema_to":"0059_privacy_fence","replayed":{"erasure":3,"withdrawal":1,"policy_revocation":0,"message_deletion":0,"announcement_deletion":0},"documents":338}}
```

`backup-inspect`:

```json
{"backups":[{"folder":"…","created":"…","schema":"0059_privacy_fence",
  "compatible":"same|older|newer|other_installation|damaged|unsupported",
  "documents":340,"bytes":91234567,"changes_after":{"erasure":4,"withdrawal":1,"policy_revocation":0,"message_deletion":0,"announcement_deletion":0},"protected":true}],
 "pre_upgrade":{"created":"…","from":"0059_…","to":"0060_…","usable":true} }
```

`changes_after` counts live journal records with `at > created`. `replayed` and `changes_after`
always carry one count per kind (`journal.KINDS`), zero included: from 0061 that is five keys. `pre_upgrade.usable` is true only
when `from` equals this payload's head (section 3.6). `recover-secrets` returns `{"recovered":true}`.

### 1.6 `restore-state.json`

```json
{"phase":"staging|swapped|confirmed|reinitializing","started":"iso","source":"folder or pre-upgrade","schema":"rev","damaged":"pg.damaged-<time> or null"}
```

In the data root, not in `restore\` (deleting `restore\` must never lose the phase). Written through
`.new` and `os.replace`, as `cli.write_ports` (`cli.py:60-63`).

### 1.7 Error codes (new) and their Vietnamese text

Codes that can stop a start go into `failure_text` (`runtime.rs:282-320`). All of them go into the
UI map `BACKUP_MESSAGES` (`apps/desktop/src/settings/backup.ts`).

| Code | Raised by | Message (vi) |
| --- | --- | --- |
| `BACKUP_BUSY` | `backup.lock` is taken | Đang có một lần sao lưu hoặc khôi phục khác chạy. Hãy chờ nó xong. |
| `BACKUP_DESTINATION_INVALID` | `--to` is missing, not a folder, or not writable | Không ghi được vào thư mục đã chọn. Hãy chọn một thư mục có sẵn mà tài khoản này ghi được. |
| `BACKUP_DESTINATION_INSIDE_DATA` | `--to` is under the data folder or the payload | Không lưu bản sao vào thư mục dữ liệu hay thư mục cài của ứng dụng. Hãy chọn thư mục khác, tốt nhất là trên ổ đĩa khác. |
| `BACKUP_NO_ROOM` | not enough free space at the destination | Ổ đĩa đích không đủ chỗ trống để sao lưu. Hãy giải phóng dung lượng hoặc chọn ổ đĩa khác. |
| `BACKUP_DUMP_FAILED` | pg_dump, or the `--list` check, failed | Không sao lưu được cơ sở dữ liệu. Dữ liệu hiện tại không bị thay đổi; hãy thử lại. |
| `BACKUP_STORAGE_BUSY` | the store stayed `STORAGE_BUSY` for 30 s | Kho tài liệu đang bận nên chưa sao lưu được. Hãy thử lại sau ít phút. |
| `BACKUP_DOCUMENT_MISSING` | a required object is absent and neither an erasure, a cleanup nor a quarantine explains it | Thiếu một tệp hồ sơ trong kho tài liệu nên chưa sao lưu được. Kho tài liệu có thể đã hỏng; hãy xem nhật ký. |
| `BACKUP_DOCUMENT_DAMAGED` | an object fails its digest check and is not quarantined | Một tệp hồ sơ trong kho tài liệu không khớp mã kiểm tra nên chưa sao lưu được. Kho tài liệu có thể đã hỏng; hãy xem nhật ký. |
| `BACKUP_WRITE_VERIFY_FAILED` | the read-back of the destination differs | Bản sao lưu vừa ghi đọc lại không khớp (ổ đĩa đích có thể lỗi). Bản này đã bị bỏ; hãy thử ổ đĩa khác. |
| `BACKUP_NOT_FOUND` | no manifest in `--from` | Không tìm thấy bản sao lưu trong thư mục này. |
| `BACKUP_UNSUPPORTED_FORMAT` | `format` is unknown | Bản sao lưu có định dạng mà phiên bản này không đọc được. |
| `BACKUP_DAMAGED` | the manifest or the journal copy is invalid, or a size or hash differs | Bản sao lưu bị hỏng hoặc thiếu tệp (không khớp mã kiểm tra). Dữ liệu hiện tại không bị thay đổi. |
| `BACKUP_NEWER_THAN_APPLICATION` | the schema revision is unknown to this payload | Bản sao lưu do một phiên bản mới hơn của ứng dụng tạo. Hãy cài phiên bản đó rồi khôi phục. Dữ liệu hiện tại không bị thay đổi. |
| `BACKUP_FROM_OTHER_INSTALLATION` | `instance_id` or the storage binding differs, or a journal record names another tenant | Bản sao lưu thuộc một bản cài khác (máy, tài khoản Windows hay thư mục dữ liệu khác). Phiên bản này chỉ khôi phục tại chỗ. |
| `RESTORE_PENDING` | `backup` while `restore-state.json` or `restore-request.json` exists | Đang có một lần khôi phục chưa xong. Hãy mở ứng dụng để nó hoàn tất hoặc hoàn tác, rồi sao lưu. |
| `RESTORE_NO_ROOM` | not enough free space on the data volume | Ổ chứa dữ liệu không đủ chỗ để khôi phục (cần giữ cả bản hiện tại cho tới khi khôi phục xong). Hãy giải phóng thêm dung lượng. |
| `RESTORE_JOURNAL_NOT_SYNCED` | the current database cannot be read, and the flag was not given | Không đọc được cơ sở dữ liệu hiện tại nên chưa đối chiếu được nhật ký xóa. Những lần xóa hay rút đồng ý trong lúc sự cố xảy ra có thể chưa được ghi. Chỉ tiếp tục nếu bạn chấp nhận điều đó. |
| `RESTORE_JOURNAL_UNAVAILABLE` | the current database cannot be read and the journal file is missing or damaged; no flag overrides it | Không đọc được cơ sở dữ liệu hiện tại và nhật ký xóa cũng mất hoặc hỏng, nên ứng dụng không khôi phục để tránh làm sống lại dữ liệu đã xóa. Hãy liên hệ người hỗ trợ. |
| `RESTORE_DOCUMENTS_INCOMPLETE` | the restored database needs an object that is in neither the backup nor the store | Bản sao lưu thiếu tệp hồ sơ mà cơ sở dữ liệu của nó cần. Dữ liệu hiện tại được giữ nguyên. |
| `RESTORE_FAILED` | any failure before confirmation, with the old data back in place | Không khôi phục được. Dữ liệu hiện tại được giữ nguyên. Chi tiết trong nhật ký. |
| `RESTORE_ROLLBACK_FAILED` | the new data failed and the old data could not be put back | Khôi phục bị dừng giữa chừng và chưa đưa được dữ liệu cũ về. Đừng xóa tệp restore-state.json hay thư mục restore trong thư mục dữ liệu; hãy mở lại ứng dụng để thử hoàn tác, hoặc liên hệ người hỗ trợ. |
| `RESTORE_UNFINISHED` (added in PR B) | step 17 failed after confirmation; the new data is in place and the next start completes it | Đã khôi phục dữ liệu nhưng chưa đưa xong tệp hồ sơ vào kho tài liệu. Đừng xóa tệp restore-state.json hay thư mục restore trong thư mục dữ liệu; cắm lại ổ chứa bản sao lưu rồi mở lại ứng dụng. Nếu ổ mang tên khác lần trước, chạy lệnh restore --from với thư mục bản sao lưu đó (hướng dẫn vận hành mục 8). |
| `PRE_UPGRADE_COPY_MISSING` | `--pre-upgrade` with no usable copy | Không còn bản sao trước khi nâng cấp (bản này tự xóa sau 7 ngày hoặc sau một lần xóa ứng viên). |
| `PRE_UPGRADE_NOT_FOR_THIS_VERSION` | the copy's `from` is not this payload's head | Bản sao trước khi nâng cấp không dành cho phiên bản này. Chỉ phiên bản đã dùng trước lần nâng cấp mới khôi phục được nó. |
| `ERASURE_JOURNAL_BUSY` | the journal lock stayed taken for 10 s | Nhật ký xóa dữ liệu đang được ghi bởi một tiến trình khác. Hãy thử lại. |
| `ERASURE_JOURNAL_DAMAGED` | the journal is damaged and cannot be rebuilt from the database (restore with the flag only) | Nhật ký xóa dữ liệu (erasure-journal.jsonl) bị hỏng và không dựng lại được, nên ứng dụng dừng để không làm sống lại dữ liệu đã xóa. Đừng chép đè tệp này; hãy liên hệ người hỗ trợ. |
| `ERASURE_JOURNAL_UNWRITABLE` | append, repair or fsync failed (stops `prepare`; a warning while running) | Không ghi được nhật ký xóa dữ liệu trong thư mục dữ liệu. Hãy kiểm tra dung lượng ổ đĩa và quyền ghi rồi mở lại ứng dụng. |
| `ERASURE_REPLAY_FAILED` | `privacy_fence_replay_v1` or the file cleanup failed | Không áp lại được các lần xóa hay rút đồng ý đã ghi trong nhật ký, nên ứng dụng không mở dữ liệu. Chi tiết trong nhật ký. |
| `SECRETS_UNREADABLE` / `SECRETS_MISSING` (changed text) | — | existing text + Có thể đặt lại khóa cho tài khoản Windows này; dữ liệu không bị xóa. |
| `SECRETS_REJECTED` | `prepare` or `recover-secrets`: one of the three logins is refused for its password (section 5 step 1) | Khóa của dữ liệu đọc được nhưng cơ sở dữ liệu không chấp nhận. Có thể đặt lại khóa cho tài khoản Windows này; dữ liệu không bị xóa. |
| `SECRETS_READABLE` | recover-secrets is not needed | Khóa của dữ liệu vẫn dùng được; không cần đặt lại. |
| `SECRETS_RECOVERY_FAILED` | single-user mode failed | Không đặt lại được khóa của dữ liệu. Dữ liệu không bị thay đổi; chi tiết trong nhật ký. |

Warning event, not an error: `ERASURE_JOURNAL_REPAIRED` (the damaged file was set aside and the
journal rebuilt; nothing was lost because the database held every record).

Existing codes reused: `ALREADY_RUNNING`, `API_ALREADY_RUNNING`, `NOT_PREPARED`,
`PATH_NOT_SUPPORTED_BY_POSTGRESQL`, `CLUSTER_*`, `DATABASE_MIGRATION_FAILED`.

### 1.8 Tauri (`apps/desktop/src-tauri/src/backups.rs`, `jobs.rs`, registered in `main.rs:267-274`)

```rust
/// `backup-inspect`. Short. The app window only (`paths_for`, main.rs:31-39).
#[tauri::command] async fn backup_inspect(window: WebviewWindow, shell: State<'_, Shell>,
    folder: String, verify: bool) -> Result<Value, String>;

/// `backup --to folder`, in the background. Events: `backup-progress` {stage, done, total}
/// and `backup-done` {ok, code, result}.
#[tauri::command] fn backup_create(window: WebviewWindow, shell: State<'_, Shell>, app: AppHandle,
    folder: String) -> Result<(), String>;
#[tauri::command] fn backup_cancel(window: WebviewWindow, shell: State<'_, Shell>) -> Result<(), String>;

/// `restore --request …` (validation only), then an information box ("Ứng dụng sẽ đóng để
/// khôi phục. Hãy mở lại ứng dụng."), then the runtime is stopped and the app exits.
#[derive(Deserialize)] #[serde(tag = "kind")]
enum RestoreSource { Folder { folder: String }, PreUpgrade }
#[tauri::command] async fn backup_restore_request(window: WebviewWindow, shell: State<'_, Shell>,
    app: AppHandle, source: RestoreSource, accept_unsynced_journal: bool) -> Result<Value, String>;
```

Shell changes:

- `models.rs`'s `Models` becomes `jobs.rs` `Job::start(paths, args, app, progress_event,
  done_event)`; Models and backups each hold their own `Job`. No stdin is needed any more.
- **Restore on the next open, not inside the running shell.** `supervise` (`main.rs:215-226`)
  checks `restore-request.json` in the data folder before `Runtime::start`. If it exists, it opens
  the static `public/splash-restore.html` ("Đang khôi phục dữ liệu từ bản sao lưu… Việc này có
  thể mất vài phút; đừng tắt máy.") instead of `splash.html`; a second static page avoids relying
  on a query string in `WebviewUrl::App`. `supervise` runs in the `setup` hook on the main
  thread, so the restore must not block it (the splash would not paint for minutes): the tail of
  `supervise` from `Runtime::start` on becomes `start_runtime(handle, paths)`, and a worker
  thread runs `restore --pending` (a child inside the shell's job), then calls
  `run_on_main_thread` for `error_box(failure_text(code))` on failure and for `start_runtime`
  in every case, on the restored data or on the data that was kept. `OnceLock<Arc<Runtime>>`
  stays; there is no `launch()` refactor and no splash event permission. Closing the splash
  ends the shell, and the job kills the restore child; the next `prepare` finishes or undoes it
  by phase (section 3.5).
- recover-secrets: on `Startup::Failed("SECRETS_UNREADABLE" | "SECRETS_MISSING" |
  "SECRETS_REJECTED")`, `fail` calls a new `native::confirm_box` (`MessageBoxW` with `MB_YESNO`,
  next to `native.rs:139-154`). On Yes it runs `recover-secrets` on a worker thread (it stops
  the cluster and runs single-user mode: seconds, not instant), then reports the outcome with
  `error_box` or an information box asking the user to open the app again; then it exits.
- Pre-upgrade copy: on `Startup::Failed("DATABASE_NEWER_THAN_APPLICATION")` when
  `backups\before-upgrade.json` exists, `confirm_box` offers it; Yes runs
  `restore --request --pre-upgrade` and asks the user to open the app again.

### 1.9 Settings UI (`apps/desktop/src/settings/backup-panel.tsx`, `backup.ts`)

Mounted next to `ModelsPanel` under the same conditions: admin, `standalone`, shell present
(`main.tsx:335-337`).

- **Sao lưu**: a field "Thư mục lưu bản sao lưu" (the pattern of the models import field,
  `models-panel.tsx:190-230`), "Sao lưu ngay", progress (Đang đối chiếu nhật ký xóa… / Đang sao
  lưu cơ sở dữ liệu… / Đang chép tài liệu… / Đang đọc lại để kiểm tra…, with the count "12/340
  tệp" beside it, outside the live region), and "Dừng". When
  done: folder, size, time. If `protected` is false: "Thư mục này không giới hạn quyền đọc (ổ
  USB/FAT). Bản sao lưu chứa dữ liệu cá nhân chưa mã hóa; hãy cất ở nơi an toàn."
- **Khôi phục**: a folder field, "Kiểm tra" (inspect `--verify`), and a list with time, schema,
  number of documents, compatibility, and the kinds with a non-zero count, for example "2 lần xóa
  ứng viên, 1 lần rút đồng ý và 1 lần xóa tin nhắn sau thời điểm này sẽ được làm lại khi khôi
  phục." (`changesAfterText` in `backup.ts`; with none: "Sau thời điểm này chưa có lần xóa ứng
  viên, rút đồng ý, thu hồi chính sách, xóa tin nhắn hay xóa thông báo nào."). "Khôi phục…" opens a dialog with a required checkbox: "Tôi hiểu toàn bộ dữ liệu hiện tại
  (hồ sơ, tài khoản, phiên đăng nhập) sẽ trở về như lúc sao lưu; ứng dụng sẽ đóng và cần mở lại."
  and the lines in `backup-panel.tsx`: "Khôi phục thay toàn bộ dữ liệu hiện tại (hồ sơ, CV, tài
  khoản, phiên đăng nhập) bằng dữ liệu lúc sao lưu. Những thay đổi tài khoản sau thời điểm đó (khóa
  tài khoản, đặt lại mật khẩu, mật khẩu đã tự đổi, tên hiển thị, thêm người dùng) sẽ mất; hãy làm
  lại sau khi khôi phục. Ứng dụng sẽ đóng, lần mở sau khôi phục rồi mọi người phải đăng nhập lại."
  and: "Mật khẩu cũ (kể cả mật khẩu đã đặt lại hoặc đã tự đổi vì bị lộ) sẽ dùng được trở lại. Ứng
  dụng không nhắc lại được sau khi khôi phục, nên trước khi khôi phục hãy ghi lại những tài khoản đã
  đặt lại hoặc tự đổi mật khẩu sau thời điểm sao lưu để đặt lại hoặc đổi lại lần nữa." In
  `src-tauri/src/backups.rs`, `RESTORE_CONFIRM` states: "Mọi việc làm sau thời điểm đó sẽ mất, kể
  cả tài khoản mới, mật khẩu đã đặt lại, mật khẩu đã tự đổi hay tài khoản đã khóa; hãy làm lại sau
  khi khôi phục. Mật khẩu cũ (kể cả mật khẩu đã đặt lại hoặc đã tự đổi vì bị lộ) sẽ dùng được trở
  lại: trước khi khôi phục, ghi lại những tài khoản đã đặt lại hoặc tự đổi mật khẩu sau thời điểm
  sao lưu để đặt lại hoặc đổi lại lần nữa." and `RESTORED` states: "Những thay đổi tài khoản sau
  thời điểm sao lưu (tài khoản mới, mật khẩu đã đặt lại, mật khẩu đã tự đổi, tài khoản đã khóa) cần
  làm lại. Hãy đặt lại hoặc đổi lại lần nữa mật khẩu của những tài khoản đã đặt lại hoặc tự đổi sau
  thời điểm sao lưu, nhất là mật khẩu từng bị lộ."
- The pre-upgrade copy is not offered here (section 3.6).
- Disclosure, always visible (DAT-007 requires residual limits to be disclosed): "Bản sao lưu cũ
  vẫn chứa dữ liệu của người đã bị xóa sau thời điểm sao lưu, cùng tin nhắn và thông báo quản trị
  viên đã xóa sau đó, cho tới khi bạn tự xóa thư mục đó. Khi khôi phục bằng ứng dụng này, những
  người đó, những tin nhắn và thông báo đó được xóa lại, những lần rút đồng ý và thu hồi chính sách
  được áp lại trước khi dữ liệu mở ra. Nếu ai đó tự đưa bản sao lưu vào PostgreSQL bằng công cụ
  khác, bước này không xảy ra. Phần dữ liệu đã xóa có thể còn trên vùng trống của ổ đĩa."

---

## 2. Backup algorithm

Run as `backup --to DEST`, while the app is running or while it is closed.

1. Validate `DEST`: it exists, is a directory, `DEST.resolve()` is not under `layout.data` or
   `layout.payload`, and a probe file can be created and removed. Otherwise `BACKUP_DESTINATION_*`.
2. If `restore-state.json` or `restore-request.json` exists: `RESTORE_PENDING`. Take `backup.lock`
   (`BACKUP_BUSY`). Try `owning` without blocking:
   - free: the app is closed. Keep the lock, read the secrets, start the cluster on
     `ports.choose(saved.postgres)`, stop it in `finally`. `NOT_PREPARED` if `config/api.json` is
     missing, or if the stored revision is not this payload's head (a new version installed but
     not opened yet, or a newer database): the journal steps need `cv.privacy_fence` and this
     payload's replay function, and `backup` never migrates. The UI says "Hãy mở ứng dụng một
     lần rồi sao lưu";
   - taken: use `cluster.running_port`; `DATABASE_STOPPED` if None. The running `prepare` has
     already brought the schema to head.
3. Sweep `DEST\cv-backup-*.partial` folders that carry the marker, or that hold a `manifest.json`
   of our format.
4. `journal.reconcile(layout, port, owner, mode="append")` under `erasure-journal.lock`
   (section 4.2).
5. Snapshot: superuser connection, `autocommit=False`,
   `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();`. In the same
   transaction read the revision, `instance_id`, storage binding, `pg_database_size`, the
   quarantined count, and the required documents:

   ```sql
   SELECT i.object_key, i.byte_count, i.content_digest FROM cv.file_intent i
   WHERE i.storage_instance_id IS NOT NULL AND i.state='finalized'
     AND i.storage_invalidated_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM cv.storage_cleanup c
       WHERE (c.tenant_id,c.scope_id,c.intent_id)=(i.tenant_id,i.scope_id,i.id))
   ```

   `storage_removed_at` is not filtered: a removal is reversible and keeps the file
   (`0043…sql:727`).
6. Free space: `DEST` free ≥ `database_bytes + Σbytes + 64 MiB`, or `BACKUP_NO_ROOM`.
7. Create `DEST\cv-backup-<local time>.partial\` with the marker, run `protect_directory`, then
   `protected = windows_privacy.private(partial)` (False on `OSError`).
8. `pg_dump --format=custom --snapshot=<id> --host=127.0.0.1 --port … --username=cv_cluster_admin
   --no-password cv_manager` with **stdout piped to Python**, which hashes 1 MiB chunks while
   writing `.partial\database.dump`, then fsyncs. stderr goes to `logs\pg_dump.log` through
   `tool_log` (only pg_dump's own lines, without the server's DETAIL and CONTEXT); the password
   is in `PGPASSWORD` of the child only (a streaming variant of `upgrade._tool`,
   `upgrade.py:66-85`). The destination path never reaches a PostgreSQL tool, so `ansi_safe` and
   8.3 names do not matter there. Keep the snapshot transaction open until pg_dump exits, then
   check the archive with `pg_restore --list` reading the file through **stdin** (the TOC is at
   the start). Close the snapshot.
   A custom archive written to a pipe cannot go back to fill in its data offsets, so the TOC of
   this archive has none. That is fine for one job reading the data blocks in the order they
   were written; it rules out `pg_restore -j` and any list that **reorders** entries (section
   3.3 step 11 only deletes entries). `[UNVERIFIED]`: that PostgreSQL 18's `pg_dump` and
   `pg_restore` put stdout/stdin in binary mode on Windows for the custom format; test T1
   round-trips a streamed archive with bytea data.
9. Documents: build `LocalFileStorage(layout.documents, realm_key, …)` as
   `runtime.check_documents` does (`runtime.py:56-72`). `STORAGE_BUSY` at initialization is
   retried with backoff for up to 30 s, then `BACKUP_STORAGE_BUSY`. For each listed key run
   `read_verified(key, bytes, digest)`, write `documents\<hex>`, fsync. A missing or failing key is
   queued, not yet an error.
10. `journal.reconcile` again. For each queued key, read in a fresh superuser transaction: it is
    accepted, and listed in `documents.absent`, when its intent no longer exists or its scope has
    an `erasure_file` row for the key (`erased`), when it now has a `storage_cleanup` row
    (`cleaned`), or when `storage_invalidated_at` is now set (`invalidated`). Otherwise
    `BACKUP_DOCUMENT_MISSING` or `BACKUP_DOCUMENT_DAMAGED`.
11. Copy `erasure-journal.jsonl` into `.partial` under `erasure-journal.lock`, and hash it.
12. Write `manifest.json` (`.new`, rename inside `.partial`), fsync.
13. **Read back**: reopen every file in `.partial` (dump, documents, journal copy, manifest) and
    hash it again. A difference gives `BACKUP_WRITE_VERIFY_FAILED` and the `.partial` folder is
    removed. Limit: a read right after a write may come from the Windows cache rather than the
    medium; `backup-inspect --verify` after reinserting the drive is the full check, and the UI
    suggests it for removable drives.
14. Remove the marker; `os.replace(.partial, final)`. **This is the commit point.** Print the result.

### Crash points (backup)

| Crash after step | What is left | Who cleans it |
| --- | --- | --- |
| 2–6 | nothing, or the cluster started by backup | the next `prepare` finds it running and uses it (`cli.py:107-110`) |
| 7–13 | `.partial` with the marker (personal data, protected where the volume allows) | step 3 of the next backup into the same folder; the UI says an interrupted backup may leave a `*.partial` folder |
| 14 | a complete backup | — |

An erasure during a backup: the scope is in the dump, but the journal copy (step 11) or the live
journal at restore time fences it. A cleanup that races the copy of the same object can fail on a
sharing violation (cleanup asks for write access, the reader shares READ|DELETE,
`document_storage_fs.py:512-525`); maintenance keeps the request `files_pending` and retries
(`erasure.py:101-115`). That is acceptable.

---

## 3. Restore algorithm (in place, app closed)

From the UI: `restore --request` validates and writes `restore-request.json`; the app exits; at the
next open the shell runs `restore --pending`. From the command line, `restore --from DIR` does both
at once. Both need `run.lock`, so the app is closed.

### 3.1 Verify, with nothing touched yet (stage `verify`)

**`restore --request`** (from the Settings panel, while the app runs) does only what is quick and
read-only: the manifest's structure and sizes (step 2 without hashing; the full hash is the
"Kiểm tra" button, `backup-inspect --verify`, and is repeated by `--pending`), the schema (step 3),
the PostgreSQL major (step 4) and the installation check of step 7 against the running cluster
(`cluster.running_port`, superuser, read-only). It does not start or stop the cluster, call
`ensure_roles`, reconcile the journal, or take `run.lock`. Then it writes `restore-request.json`
(`{"source": folder or "pre-upgrade", "created": manifest time, "accept_unsynced_journal": bool}`)
through `.new` and a rename. `restore --pending` and `restore --from` run every step below.

1. Take `owning`, `serving` and `backup.lock`. If `restore-state.json` exists, run
   `restore.recover` first (section 3.5). Delete `restore-request.json` now: one attempt per
   request, so a failure does not loop at every start.
2. Manifest: `format`, sizes, and the sha256 of the dump, every document and the journal copy
   (`BACKUP_NOT_FOUND`, `BACKUP_UNSUPPORTED_FORMAT`, `BACKUP_DAMAGED`). Every line of the journal
   copy must be a valid record (`BACKUP_DAMAGED`). For `--pre-upgrade`, section 3.6.
3. Schema: `ScriptDirectory.walk_revisions()` (as `installation.migrate`, `installation.py:59-73`).
   An unknown revision gives **`BACKUP_NEWER_THAN_APPLICATION`** before any write.
4. `postgresql_major` must equal `cluster.MAJOR` (`cluster.py:30`), or
   `CLUSTER_VERSION_UNSUPPORTED`.
5. Start the current cluster as `prepare` does (secrets, `running_port` or `start`), then run
   `restore.recover_database` (section 3.5) and `ensure_roles`. If the cluster cannot start or
   `cv_manager` cannot be read, go to section 3.7.

### 3.2 Journal and installation (stage `journal`)

6. `journal.reconcile(mode="full")` against the current database (section 4.2): the file and the
   current `privacy_fence` become the same union.
7. Installation check against the current database: `instance_id` equal to the manifest's, and
   `LocalFileStorage(...).root_binding()` (`document_storage.py:255-258`) equal to the manifest's
   `storage_binding` when that is not null. Every tenant named in the backup's journal copy must be
   a tenant of this installation. Otherwise `BACKUP_FROM_OTHER_INSTALLATION`, with the live journal
   unchanged. The backup's records are now held **in memory** only; they are written to the live
   journal at confirmation (step 17), never earlier.
8. Free space on the data volume: ≥ `database_bytes × 1.2 + dump bytes + 2 × bytes of the
   manifest's documents whose probe in the live store is not VALID + the document store's free
   reserve + 64 MiB`, or `RESTORE_NO_ROOM`. Each such document is on disk twice at the peak: its
   gathered copy stays in `restore\documents` until the restore is cleared while publication
   writes it into the store, and the store refuses a write that would eat into its reserve. This
   is an upper bound: step 14 copies only those the restored database still needs.

### 3.3 Stage (stages `copy`, `database`)

9. Write `restore-state.json` with `phase=staging`.
10. Copy the dump to `restore\database.dump`, checking its sha256 again while copying (the source
    may have changed since step 2). No document is copied yet: which ones are still needed is
    known only after the replay (step 14), and copying earlier would put the PDFs of people erased
    after the backup back on the data volume. **Nothing is written to the live store.**
11. Build `cv_manager_restore`, connected as `cv_cluster_admin` to `postgres`:
    `DROP DATABASE IF EXISTS cv_manager_restore; CREATE DATABASE cv_manager_restore OWNER cv_migrator;
    REVOKE ALL ON DATABASE cv_manager_restore FROM PUBLIC`. Then as `cv_migrator`, connected to it:
    `CREATE SCHEMA cv_ext; REVOKE ALL ON SCHEMA cv_ext FROM PUBLIC; CREATE EXTENSION pg_trgm SCHEMA cv_ext`,
    exactly as 0046 does, so the extension keeps its owner. `pg_restore --list` of the dump,
    without the entries `SCHEMA - cv_ext`, `EXTENSION - pg_trgm` and `COMMENT - EXTENSION pg_trgm`,
    is written to `restore\restore.list`. Then
    `pg_restore --exit-on-error --single-transaction --use-list=<restore.list> --dbname=cv_manager_restore
    --host … --username=cv_cluster_admin --no-password <ansi_safe(restore\database.dump)>`, with
    `PGPASSWORD`. The list keeps the dump's own order with entries only removed, and the restore
    is one job, because the streamed archive has no data offsets (section 2 step 8).
    pg_restore's stderr goes to a pipe that a thread reads into memory (never to a file) and only
    what `safe_logging.postgres_tool_log` keeps reaches `logs\pg_restore.log`: lines that start with
    `pg_restore: ` (the TOC entry being processed, `error:` and `warning:` lines), each cut at its
    first quote mark, which becomes `"?"`, unless the quote is a lowercase SQL name right after
    `table`, `constraint`, `relation`, `column` and the like (a value is quoted after a colon, as
    in `invalid input syntax for type uuid: "..."`); UUIDs become `<uuid>`; at most 40 lines of
    300 characters. Its `detail:` and `hint:` lines and every unprefixed line (the server's DETAIL
    `Key (...)=(...)`, CONTEXT `COPY t, line N, column c: "..."`, LINE, caret and `Command was:`)
    are dropped, and a last line counts them. Where a value ends cannot be known (it may hold
    quote marks and newlines, so lines that look like pg_restore's own), so once a line was cut at
    a value or a line was dropped, only lines of fixed text are kept: `while PROCESSING TOC:` (and
    `INITIALIZING`, `FINALIZING`) and `warning: errors ignored on restore: N`. The programs run
    with `LANGUAGE`, `LC_MESSAGES` and `LANG` set to `C` (`tool_log.ENGLISH`): translated, they
    quote with `« »` and print `Detail:`, which this reduction does not read; typographic quotes
    and U+FFFD count as quote marks all the same. A row that fails to load therefore names its table
    and error class, never its values (`log_error_verbosity=terse` only covers the server's own
    log). Under an install folder whose name is not ASCII, `ansi_safe` gives the program's 8.3
    path and pg_restore names itself by it (`PG_RES~2: error: ...`, measured on PostgreSQL 18);
    `tool_log` passes that name to `postgres_tool_log`, which writes such lines back as
    `pg_restore: ...` before reducing them.
    `[UNVERIFIED]` that this reproduces owners, grants, RLS, FORCE RLS and SECURITY DEFINER owners;
    test T1 compares a catalog fingerprint (owners, ACLs, `relrowsecurity`, `relforcerowsecurity`,
    `prosecdef`, extension owner) of the source and the restored database. Database-level grants
    are reapplied by `ensure_roles` (`cluster.py:242-246`). As built (section 10, item 3), the
    staging database also gets `GRANT TEMPORARY … TO cv_guard`, which 0013 grants on the database
    it ran in and an archive made without `--create` does not carry; T1 proves the fingerprint,
    database access list included, is equal.
12. `--fail-at staged`.

### 3.4 Swap, verify, confirm (stages `swap` … `cleanup`)

13. Write `phase=swapped`. Terminate other sessions on both databases (as
    `scripts/demo_snapshot.py:230-245`). In **one transaction**:
    `ALTER DATABASE cv_manager RENAME TO cv_manager_previous; ALTER DATABASE cv_manager_restore RENAME TO cv_manager;`
    `[UNVERIFIED]` that `ALTER DATABASE … RENAME` runs inside a transaction block (PostgreSQL
    forbids it only for `SET TABLESPACE`); test D1 proves it. Fallback: two autocommit
    statements; section 3.5 handles the state between them. `--fail-at swapped`.
14. Verify on the new `cv_manager`, inside the locks `restore` already holds. `prepare`'s body
    after the locks is extracted into `prepare_locked(layout, port, owner)`, which both `prepare`
    and `restore` call (a second `serving` in one process would refuse itself, `cli.py:66-81`):
    `ensure_roles` (grants on the renamed database), `installation.migrate` (brings an older backup
    to head; it reads `cluster.DATABASE`, `installation.py:287`, which is now the restored data),
    `runtime.write`, `runtime.check_documents` (opens the store; it does **not** compare the
    binding, the API does that lazily, `documents.py:125-145`), then, in this order:
    1. **Binding.** When the restored database has a `cv.storage_root_binding` row, its
       `root_identity` must equal the live store's `root_binding()`; otherwise
       `BACKUP_FROM_OTHER_INSTALLATION` and rollback. Without this the API would refuse every
       document only after the old data is gone.
    2. **Replay.** `journal.replay` with the live journal **plus the in-memory backup records**,
       database part only (no file is touched). Every record gets its fence row here, so from now
       on the restored database alone knows the full set (step 17.1 needs no in-memory state).
    3. **Sessions.** As superuser, `UPDATE cv.staff_session SET revoked_at=clock_timestamp(),
       end_reason='restore' WHERE revoked_at IS NULL` (the reason from 0062): a session signed out after the backup must not become valid
       again, and every user signs in again anyway. `[UNVERIFIED]` that no trigger refuses this
       update (none is declared on `staff_session` in the migrations).
    4. **Documents.** The required set of the restored database: the step-5 query of section 2,
       minus intents that `cv.storage_cleanup_eligible_v1(i, s, now())` already marks for cleanup
       (`0043…sql:798-812`; maintenance will clean them, and deleting an absent file succeeds),
       minus the manifest's `absent` keys. For each key whose `probe_final` in the live store is
       not `VALID`: copy it from the backup's `documents\` to `restore\documents\<hex>`, checking
       size and sha256 against the manifest and the database's `content_digest`. A key in neither
       place gives `RESTORE_DOCUMENTS_INCOMPLETE`. The files of scopes erased by the replay are no
       longer in the required set, so they are never copied. The restore does not depend on the
       backup drive after this step.
    5. `installation.configure`.
    `upgrade.before_migration` is **not** called: the backup is itself the copy of the older data,
    and calling it would overwrite a pre-upgrade copy that may still be needed.
15. Any error in step 14 → **rollback**: terminate sessions; in one transaction rename
    `cv_manager` → `cv_manager_failed` and `cv_manager_previous` → `cv_manager`; drop
    `cv_manager_failed`; delete `restore\` and `restore-state.json`; report `RESTORE_FAILED`. If the
    rollback fails, report `RESTORE_ROLLBACK_FAILED` and keep the state file. In the
    damaged-cluster path (section 3.7) the rollback is the undo described there instead.
16. Write `phase=confirmed`. `--fail-at confirmed`.
17. **Roll forward** (`restore.finish`, idempotent, also run by recovery):
    1. `journal.reconcile(append)`: the restored database's fence rows (which now include the
       backup's records and the replayed ones, step 14.2) are appended to the live journal. A
       crash before this point loses nothing: recovery runs the same reconcile;
    2. `DROP DATABASE IF EXISTS cv_manager_previous`;
    3. for each `restore\documents\<hex>` whose `probe_final` is not `VALID` in the store:
       `stage` and `publish` (the foundation's verified write path, `document_storage.py:392-461`;
       `stage` refuses a key already in `objects\`, so a rerun skips published keys first);
    4. reconcile the store to `R` = every `file_intent.object_key` of the restored database, **any
       instance, any state**: list `objects\` and `staging\` of the namespace, skip names that are
       not 32 hex (plus suffix), and remove the others that are not in `R` with `cleanup_object` /
       `cleanup_stage`. This removes uploads made after the backup and the files of every erased
       scope. The store has no listing method today (`document_storage.py:34-65`): PR B adds
       `LocalFileStorage.keys()` (names in `objects\` and `staging\`, under the namespace lock,
       through the same checked directory handles as the other operations);
    5. delete `restore\` and `restore-state.json`, stop the cluster, print the result. The shell
       then starts `run`, whose `prepare` finds nothing to do.

### 3.5 Recovery (`restore.recover`)

`prepare` calls it in two parts. `recover_files(layout)` right after `serving` (`cli.py:97`) handles
`reinitializing` (section 3.7). `recover_database(layout, port, owner)` runs right after the
cluster starts and **before `ensure_roles`**, because `ensure_roles` creates an empty `cv_manager`
when it is missing (`cluster.py:238-241`) and the app would then open on an empty first-run
database. `restore` (step 1/5) and `backup` (by refusing, step 2) honour the same file.

| `restore-state.json` phase | State on disk | Action |
| --- | --- | --- |
| none | — | none |
| `staging` | `cv_manager` is the old data; the live store is untouched | `DROP DATABASE IF EXISTS cv_manager_restore`; delete `restore\` and the state file |
| `swapped` | the rename transaction may or may not have committed; the new data was not proven | if `cv_manager_previous` exists: rename `cv_manager` (if present) to `cv_manager_failed` and drop it, then rename `cv_manager_previous` back. Drop `cv_manager_restore` if present. Delete `restore\` and the state file. **The current data comes back.** `prepare`'s result gains `"restore":"rolled_back"` so the shell can say so |
| `confirmed` | the new data was proven | roll forward: step 17 (after `check_documents` has opened the store) |

The live store needs no rollback in any phase: it is written only after `confirmed`. When the
state carries `damaged` (section 3.7), the rows `staging` and `swapped` are replaced by the
undo of that whole path: the "old" database there is the empty one made by initdb, so recovery
puts `pg.damaged-<time>` back instead (section 3.7).

`recover-secrets` does not refuse a pending restore: there is one cluster, role passwords are
cluster-wide, and a pending restore needs working secrets to finish or roll back.

As built, `prepare`'s result carries `"restore": "rolled_back"` after `staging`, `swapped` or
`reinitializing`, and `"restore": "completed"` after `confirmed`.

### 3.6 Pre-upgrade copy (`restore --pre-upgrade`)

Restoring the pre-upgrade copy into the newer version only loses the data since the upgrade and
migrates back to the same schema, and any erasure retires the copy within about 60 s
(`upgrade.py:181-218`, `supervisor.py:245-247`). So it is offered only for the case it exists for:
the owner reinstalled the previous version after a bad upgrade.

- Source: `data\backups\before-upgrade.{dump,json}` (`upgrade.py:40,162-178`); its sha256 from the
  record, or `PRE_UPGRADE_COPY_MISSING`.
- Allowed only when the record's `from` equals this payload's head; otherwise
  `PRE_UPGRADE_NOT_FOR_THIS_VERSION`. Offered natively when `prepare` fails with
  `DATABASE_NEWER_THAN_APPLICATION` (`installation.py:72-73`) and the record exists (section 1.8).
- Same steps 5–17, with these differences: there are no documents in the copy, so the required set
  of step 14.4 must be `VALID` in the live store. Snapshot copies cleaned since the upgrade for
  expiry, withdrawal or a revoked policy drop out of that set (time passes in the copy too, and
  the replay brings the withdrawal and the revocation), and files of scopes erased since drop out
  through the replay. A copy cleaned for a reason the copy does not know (the candidate archived
  or corrected after the upgrade) still gives `RESTORE_DOCUMENTS_INCOMPLETE`, with the current
  data kept; this is a safe refusal in a rare path and is accepted. There is no backup journal; the installation
  check is skipped (the copy sits in this installation's own data folder); step 17.4 removes the
  objects uploaded after the upgrade, which are orphans for the older database.
- The newer database must be readable by the older payload at step 6: only `privacy_fence` is
  read. Its columns are fixed from 0059 on, but 0061 added two kinds (`message_deletion`,
  `announcement_deletion`) that a payload before 0061 does not know: its `journal.stored` and
  `journal.read` refuse such a row or line (`ERASURE_REPLAY_FAILED`). So `upgrade.last_erasure`
  counts an administrator's delete of a message or an announcement as it counts an erasure
  (section 4.4): the first one after the upgrade retires the copy within about 60 s, and an older
  payload is never offered a copy it could not restore. The same rule retires the copy after
  later upgrades too (0061 on), where the payload would read the row; it is kept simple on
  purpose, and such deletes are rare.
- The copy is kept after success and retires by the usual rule.
- Payloads older than this feature cannot replay; going back below it is not supported
  (PACKAGING section 11).

### 3.7 The current cluster is damaged

When the current cluster cannot start, or `cv_manager` cannot be read, the current fence rows are
out of reach.

- Without `--accept-unsynced-journal`: `RESTORE_JOURNAL_NOT_SYNCED`.
- With the flag, only if `erasure-journal.jsonl` exists and every line is a valid record;
  otherwise `RESTORE_JOURNAL_UNAVAILABLE`, which no flag overrides (DAT-007: "explicitly stops").
  Secrets must be readable (run `recover-secrets` first when they are not). As built
  (section 10, item 15) lost secrets on a cluster that does not start are part of the
  damage, and new ones are sealed.
- The installation check uses the storage binding only: the manifest's binding must equal the live
  store's `root_binding()`; a null binding is accepted only when the live store has no marker
  either. As built (section 10, item 1) the manifest's binding is never null, and the live store
  must exist (its marker is checked before the store is opened, so none is made here).
- `phase=reinitializing`, `damaged="pg.damaged-<time>"`: stop any postmaster,
  `os.replace(data\pg, data\pg.damaged-<time>)`, `cluster.initialize` (initdb into `pg.new`, then
  rename, `cluster.py:93-124`), start, `ensure_roles` (an empty `cv_manager`), then steps 6–17 as
  usual; the empty database plays the role of the old one.
- Recovery whenever `damaged` is set and the phase is `reinitializing`, `staging` or `swapped`
  (in `recover_files`, before the cluster starts): stop the cluster, delete `data\pg` if present,
  rename `pg.damaged-<time>` back, delete `restore\` and the state file. Rolling back only the
  rename pair would leave the empty initdb database in place of the user's data. At `confirmed`,
  step 17 also deletes `pg.damaged-<time>` (it holds personal data, some of it possibly erased
  since).
- The shell does not offer this path; it is a command-line procedure in PACKAGING section 11
  and in section 8 of the operator guide (Q5).

---

## 4. Privacy fence journal

### 4.1 File handling (`standalone/journal.py`)

- `locked(layout)`: `msvcrt.locking(LK_LOCK)` on `erasure-journal.lock` (Windows retries for about
  10 s), else `ERASURE_JOURNAL_BUSY`. Every read-then-write below runs under it, in `prepare`, the
  supervisor, `backup` and `restore`.
- `read(layout) -> (records, damaged: bool)`: every line must be a JSON object with exactly the
  fields of section 1.3, a known `kind`, UUIDs and an ISO time. A final line without `\n`, or any
  invalid line, sets `damaged`; valid lines are kept.
- `append(layout, records)`: open `"ab"`, write the lines, `flush`, `os.fsync`. Never truncates.
- `repair(layout, records)`: when `damaged`, rename the file to
  `erasure-journal.damaged-<time>.jsonl` (keep the latest 3), write the union to
  `erasure-journal.jsonl.new`, fsync, `os.replace`, and emit `ERASURE_JOURNAL_REPAIRED`. A missing
  file is rebuilt the same way. This is safe whenever the database is readable, because every
  record of the file is also a `privacy_fence` row once `reconcile` has run.

### 4.2 `reconcile(layout, port, owner, mode)`: file ∪ database

```sql
SELECT kind, tenant_id, subject_id, at FROM cv.privacy_fence
```

Run as the superuser, who bypasses RLS (as `upgrade.retire`, `upgrade.py:200-212`).

- `append` mode (supervisor, backup): file records ∪ fence rows; append the rows the file lacks;
  repair if the file is damaged or missing.
- `full` mode (prepare, restore): also replay the file records the database lacks, each through
  `privacy_fence_replay_v1` in its own transaction (section 4.3); this writes their fence rows.
  After it, file and database hold the same set.

Where it is called:

- `prepare`, after `migrate` and `check_documents`, before `configure`, mode `full`, with the file
  cleanup of section 4.3. Failure: `ERASURE_JOURNAL_UNWRITABLE` or `ERASURE_REPLAY_FAILED`, and the
  start stops.
- The supervisor: after `prepare` it unseals the owner secret once and keeps it in `Run` (new:
  `_retire_copy` unseals it on every call today, `supervisor.py:255-266`; it uses the cached one
  from now on). A daemon thread, like `_forward` (`supervisor.py:57-64`), owns one superuser
  connection, runs `LISTEN cv_privacy_fence` and iterates `connection.notifies()` (psycopg 3.3,
  `pyproject.toml:15`), putting `("fence", "")` on `self.events` for each notification; on a lost
  connection it reconnects with a back-off. `_drain_commands` handles source `"fence"` by running
  `reconcile(append)` on the main thread (one writer per process; the file lock covers the other
  processes). The 60 s block of the main loop (`supervisor.py:244-247`) runs a new `_sync_journal`
  **next to** `_retire_copy`, not inside it, because `_retire_copy` returns at once when there is
  no pre-upgrade copy; that pass is the fallback for a lost notification. A `"fence"` event that
  arrives during `_start_api` is dropped there (that loop reads only stdin and the API) and is
  caught by the 60 s pass. On failure: `{"event":"warning","code":"ERASURE_JOURNAL_UNWRITABLE"}`
  and a retry at the next pass.
- `Run._shutdown`, before `cluster.stop` (`supervisor.py:268-278`).
- `backup` steps 4 and 10; `restore` steps 6, 14 and 17.

**What stays open.** Notifications are delivered at commit, so the file trails the database by
the time of one append. Losing a fence entirely needs the database to be destroyed in that window
and then a restore with `--accept-unsynced-journal` (section 3.7), which the user confirms
explicitly. Writing the file from inside the API transaction would close it, but would need a
settings path and file access in `cv_runtime`'s request path; it is not in these PRs.

**Not covered: rolling back the whole data folder outside the app** (System Restore, Previous
Versions, copying an old folder over the current one). The database and the journal then go back
together, and nothing in the folder can tell. An anchor outside the folder (HKCU, a second DPAPI
file) was considered and rejected: the same tools roll the registry and the profile back, and it
would turn a legitimate in-app restore into a false alarm unless it, too, were managed. It is the
same class as restoring a backup folder by hand with `pg_restore` (section 7, Q1), and PACKAGING
section 11 discloses both.

### 4.3 Replay: database and files

1. Records the database lacks (`full` mode): for each, in its own transaction,
   `SELECT cv.privacy_fence_replay_v1(kind, tenant, subject, at)`, in the order of
   `journal.REPLAY_ORDER`: an administrator's deletes of messages and announcements (0061) first,
   then withdrawals, then erasures, then policy revocations. A withdrawal needs the pinned
   policies still live (`0001_core.sql:450-472`). A deleted message that pointed at an erased
   application, replayed after the erasure, would find its row already gone through the
   erasure's cascade, and its sender's key would not be kept in `cv.support_deleted_key`
   (section 1.4a). Collect the returned object keys. Any error gives
   `ERASURE_REPLAY_FAILED`, and the start stops before the API opens.
2. Files (in `prepare` only; `restore` leaves files to step 17.4): for every collected key,
   `cleanup_stage`, `cleanup_object`, `assert_absent` on the store opened by `check_documents`.
   Absent files are fine (`document_storage.py:491-523`). The requests stay `files_pending` until
   the API's maintenance finds nothing on disk and marks them `verified` (`documents.py:601-623`).
3. In normal operation the file and the database already agree, so the cost is one query.

### 4.4 `upgrade.retire`

The "last erasure" becomes
`greatest((SELECT max(requested_at) FROM cv.erasure_request), (SELECT max(at) FROM cv.privacy_fence WHERE kind IN ('erasure','message_deletion','announcement_deletion')), (SELECT max(replayed_at) FROM cv.erasure_request))`
(`upgrade.py:189-218`). After restoring an older backup, `max(requested_at)` alone can go back in
time; the fence keeps every erasure the journal knows. An administrator's delete of a message
or an announcement (0061) counts too, so the copy goes at the first one: a payload before 0061
cannot read a fence that holds it (section 3.6).

---

## 5. recover-secrets

1. Take `owning` and `serving`. If `cluster.initialized` is false, `NOT_PREPARED`. If both secrets
   read **and** all three logins succeed (`cv_cluster_admin`, `cv_migrator`, `cv_runtime`; start
   the cluster if needed), `SECRETS_READABLE`. A login refused for its password counts as lost
   secrets (`SECRETS_REJECTED`): a crash between the ALTER ROLE and the seal of an earlier run,
   or between the two file replacements of step 5, which leaves `runtime.secret` stale while the
   superuser login still works. That is why all three are tried, here and in `prepare`.
   Telling a refused password apart: `cluster.connect` turns every `OperationalError` into
   `CLUSTER_CONNECTION_FAILED` (`cluster.py:190-208`), so a new `cluster.login_refused(error)`
   looks at `error.sqlstate == "28P01"` and, because psycopg may give no SQLSTATE for a failure
   during connection, at the libpq text "password authentication failed", which is stable since
   the cluster runs with `--locale=C` (`cluster.py:115-116`). `[UNVERIFIED]` which of the two
   psycopg 3.3 provides; test R5 settles it.
2. `cluster.stop(layout)`. If it cannot be stopped, `CLUSTER_STOP_FAILED`.
3. Generate three passwords (`secrets.token_urlsafe(32)`, as `secrets.py:117-119`) and compute each
   SCRAM-SHA-256 verifier in Python (RFC 5802/7677: PBKDF2-HMAC-SHA256, 4096 iterations, 16-byte
   salt; `StoredKey` = H(HMAC(salted, "Client Key")); `ServerKey` = HMAC(salted, "Server Key");
   `SCRAM-SHA-256$4096:<b64 salt>$<b64 StoredKey>:<b64 ServerKey>`). The passwords are ASCII, so no
   SASLprep is needed. `ensure_roles` cannot be reused: `encrypt_password` needs a live connection
   (`cluster.py:229-233`).
4. `postgres.exe --single -D <ansi_safe(cluster)> -c log_statement=none
   -c log_min_error_statement=panic -c log_error_verbosity=terse postgres` with **stdin** carrying
   three `ALTER ROLE "<name>" PASSWORD '<verifier>';` lines. stdout to DEVNULL (single-user mode
   prints result rows), stderr to `logs\postgres-single.log`. Exit code 0 and a fresh
   `pg_ctl status` == 3 are required; otherwise `SECRETS_RECOVERY_FAILED`.
5. `secrets._write` for both files (`.new` then a rename, `secrets.py:80-84`). The old files are
   simply replaced; their passwords are useless once step 4 has run. The two replacements are
   not one atomic step; a crash between them is the stale-`runtime.secret` case of step 1, which
   a rerun repairs.
6. Print `{"recovered":true}`. `--fail-at sealed` (test only) exits between steps 4 and 5.

Crash safety: each ALTER ROLE commits by itself. A crash between steps 4 and 5 leaves passwords no
file knows; the next `prepare` reports `SECRETS_UNREADABLE`, `SECRETS_MISSING` or
`SECRETS_REJECTED`, and running the command again fixes it. Nothing is printed or logged with a
password or a verifier.

As built (section 10, item 6) neither plan below is used: single-user mode is started with a
restricted copy of this process's token, as `pg_ctl` does. The original text follows.

`[UNVERIFIED]`, the largest risk: `postgres.exe` refuses to run under a token with Administrators
enabled. The desktop app runs unelevated, but the GitHub runner is elevated
(`standalone_fixture.py:166-173`). **Plan B** if the CI test fails: `pg_ctl start` (which uses a
restricted token) with `-c hba_file=<data\tmp\recover\pg_hba.conf: "local all cv_cluster_admin trust">
-c listen_addresses= -c unix_socket_directories=<private dir>`, ALTER ROLE over the socket with
psycopg, then stop. Also `[UNVERIFIED]`: paths with spaces in `-o`, and the Unix socket on Windows
PostgreSQL 18.

---

## 6. PR slicing and tests

### PR A: `feat(privacy): privacy fence and its journal outside the database` (migration: CI on GitHub)

- `0059_privacy_fence.{py,sql,_down.sql}`; `SCHEMA_REVISION`; `contracts/migration-state-29-privacy-fence.json`;
  `contracts/migration-chain.json`; the `HEAD` pins (section 1.4); DATA_DICTIONARY and
  DATABASE_DESIGN entries.
- `standalone/journal.py` (lock, read, repair, reconcile, replay); `Layout` entries.
- `prepare`: reconcile `full` with file cleanup. Supervisor: cached owner secret, `LISTEN`,
  60 s fallback, shutdown pass, warning event. `upgrade.retire` reads the fence (4.4).
- `runtime.rs` `failure_text`: `ERASURE_JOURNAL_BUSY`, `ERASURE_JOURNAL_DAMAGED`,
  `ERASURE_JOURNAL_UNWRITABLE`, `ERASURE_REPLAY_FAILED`.
- Tests:
  - `tests/auth/test_privacy_fence.py` (reusing `recruitment`, `rows_left`/`footprint` from
    `tests/auth/test_candidate_erasure.py:52-115`):
    - A1: an erasure through the API writes one `erasure` fence row per scope with `requested_at`.
    - A2: `privacy_fence_replay_v1` as `cv_runtime` or `cv_public` is permission denied; as
      `cv_migrator` it raises `ERASURE_REPLAY_DENIED` (cv_migrator inherits cv_guard,
      `cluster.py:242`, so it may execute but is not superuser).
    - A3: dump before an erasure, restore into a second database, replay: `footprint == 0`,
      `replayed_at` set, `requested_at` equals the record's time.
    - A4: replaying an absent scope returns `[]` and still writes the fence row.
    - A5: a withdrawal writes a `withdrawal` row; a contact correction writes none for the old
      scope; replaying a withdrawal on a restored copy sets `revoked_at` to the original time and
      the candidate appears on the due list.
    - A6: a policy revocation writes a row; replay inserts the revocation with an admin actor.
    - A7: `LISTEN cv_privacy_fence` receives a notification after the erasing transaction commits,
      and none after a rollback.
    - A8: the migration backfills withdrawals of current scopes and all policy revocations.
  - `tests/python/test_privacy_journal.py` (no PostgreSQL):
    - J1: append and read round trip; only the fields `v,kind,tenant,subject,at` are written.
    - J2: a final line without `\n`, or a damaged middle line (with `\n`), sets `damaged`; repair
      sets the file aside, keeps the valid lines, adds the given database set, and never
      truncates in place.
    - J3: two processes appending under the lock 200 times each: no torn or lost line.
    - J4: union by key; tenant filter for a backup copy.
  - `tests/standalone/test_privacy_journal_runtime.py`:
    - S1: `prepare` writes the journal from fence rows.
    - S2: a damaged journal is repaired by `prepare` (exit 0, warning, damaged copy kept); a deleted
      journal is rebuilt.
    - S3: under `run`, the journal has the record within 1 s of an erasure.
    - S4: `backup` while the supervisor appends: no duplicate or torn line.
    - S5: the listener's connection is ended with `pg_terminate_backend`; an erasure made then
      reaches the journal by the 60 s pass (the test shortens `RETIRE_SECONDS`), and the listener
      reconnects.

### PR B: `feat(standalone): backup, restore and recover-secrets` (CI on GitHub)

- `standalone/backup.py`, `standalone/restore.py`, `secrets.recover`, `prepare_locked` extraction,
  `restore.recover_files` / `recover_database` in `prepare`, the CLI subcommands, `SECRETS_REJECTED`
  in `prepare` (`cluster.login_refused`, three logins).
- Foundation: `LocalFileStorage.keys()` for the store reconcile (step 17.4), with a unit test in
  the existing storage tests (names only, under the namespace lock, `STORAGE_BUSY` when held).
- `tests/standalone/standalone_fixture.py`: `run(command, *args, stdin=None)`, parsing only the last
  stdout line as the result and the others as events.
- Docs: PACKAGING sections 3, 6, 11 and 14 (layout, recover-secrets, restore procedure, in place
  only, damaged-cluster procedure, residual limits including hand restores and folder rollback);
  STATUS section 3.
- `tests/standalone/test_backup_restore.py` (real PostgreSQL, Vietnamese paths). Data comes from a
  helper `tests/standalone/workspace_http.py` that drives `serve` over HTTP (bootstrap, admin
  login, policies, position, candidates with consent, PDF upload, withdraw, erase), ported from
  `tests/auth/role_business_fixture.py`, `test_ai_proposal_sql.store_upload` and
  `test_candidate_erasure.erase`. `[UNVERIFIED]` the exact HTTP sequence for a staff PDF upload.
  - T1 **backup → erase → restore keeps the candidate erased.** Candidates A, B, C with PDFs; one
    snapshot copy that has expired and been cleaned by maintenance; one document quarantined.
    Under `run`, back up to `root\"Sao lưu"`. Erase A; withdraw C's consent. Stop; `restore`;
    `prepare`. As superuser: no `privacy_scope`, `file_intent` or `document_version` rows for A's
    scopes and an `erasure_request` with `replayed_at` each; no `objects\` or `staging\` entry for
    A's keys; C's scope has `revoked_at` equal to the withdrawal time; B's PDF downloads with the
    same sha256. The catalog fingerprint of the restored database equals the source's, including
    the `pg_trgm` owner. The journal file and the manifest contain no display name or email of A,
    B or C (byte scan). `allowed(backup folder) == 1 SID` (`test_upgrade_backup.py:37-49`).
  - T1b **lost journal after an older restore.** Back up B₋₁ (before A exists); create A; back up
    B0; erase A; restore B₋₁; delete `erasure-journal.jsonl`; `prepare`; restore B0: A stays
    erased.
  - T2 **newer schema refused.** Add a no-op `0060_test_only` to the payload, `prepare`, back up,
    remove the file. `restore` gives (3, `BACKUP_NEWER_THAN_APPLICATION`); `cv_manager` unchanged
    (a sentinel row), no `cv_manager_restore`, no `restore\`, no state file; `prepare` succeeds.
  - T3 **damaged backup refused.** Flip a byte in `documents\<hex>`, separately in
    `database.dump`, separately in the journal copy: `BACKUP_DAMAGED`, nothing changed.
    `backup --damage-after-write`: `BACKUP_WRITE_VERIFY_FAILED` and no final folder.
  - T4 **interrupted restore keeps the old data.** Back up, then create a sentinel candidate S.
    - `--fail-at staged`, `prepare`: S present, no `cv_manager_restore`, no `restore\`, the store
      byte-identical to before.
    - `--fail-at swapped`, `prepare`: S present (rolled back), no `cv_manager_previous`, store
      unchanged, result has `"restore":"rolled_back"`.
    - `--fail-at swapped`, then `backup`: `RESTORE_PENDING`; then `recover-secrets` after deleting
      `owner.secret`, then `prepare`: S present.
    - `--fail-at confirmed`, `prepare`: S absent (rolled forward), no `cv_manager_previous`, no
      orphan in the store. Before the `prepare`, `data\restore\documents\` holds no key of a
      scope erased after the backup (the copy happens after the replay, step 14.4).
    - After any completed restore: every `staff_session` row of the restored database has
      `revoked_at` set (from 0062 those it ended have `end_reason='restore'`), a display name
      made before the backup is back, and the admin signs in again.
    - D1: the rename transaction is atomic (the `[UNVERIFIED]` of step 13).
  - T5 **pre-upgrade copy.** Payload with a test-only `0060` → `prepare` (copy made at 0059→0060);
    add a sentinel staff user; switch to the payload without `0060` (the reinstalled version);
    `prepare` gives `DATABASE_NEWER_THAN_APPLICATION`; `restore --pre-upgrade` succeeds, the
    sentinel is gone, the revision is 0059. A snapshot copy that expired and was cleaned after
    the upgrade does not block it (cleanup-eligible, step 14.4). With the `0060` payload, `restore --pre-upgrade` gives
    `PRE_UPGRADE_NOT_FOR_THIS_VERSION`; with the copy removed, `PRE_UPGRADE_COPY_MISSING`.
  - T6 **busy and refused.** `restore` while `run` runs: `ALREADY_RUNNING`. `backup` while `run`
    runs succeeds; a second concurrent `backup`: `BACKUP_BUSY`; `--to` inside the data folder:
    `BACKUP_DESTINATION_INSIDE_DATA`.
  - T7 **no secrets in output.** Scan every log, the stdout of backup and restore, and the manifest
    for the three passwords (as `test_upgrade_backup.py:94-97`).
  - T8 **other installation.** A backup of installation X restored into Y:
    `BACKUP_FROM_OTHER_INSTALLATION`, and Y's journal is byte-identical before and after.
  - T9 **damaged cluster.** Remove `data\pg\global\pg_control`: `restore` gives
    `RESTORE_JOURNAL_NOT_SYNCED`; with the flag and a deleted journal,
    `RESTORE_JOURNAL_UNAVAILABLE`; with the flag and the journal, the restore succeeds and an
    erasure made after the backup stays erased.
- `tests/standalone/test_recover_secrets.py`:
  - R1: delete `owner.secret`; `SECRETS_MISSING`; `recover-secrets`; `prepare` succeeds; the admin
    can log in.
  - R2: corrupt `runtime.secret`; `SECRETS_UNREADABLE`; recover; serve works.
  - R3: readable and accepted secrets: `SECRETS_READABLE`.
  - R4: new passwords differ and appear in no log; `--fail-at sealed` then a rerun recovers.
  - R5: seal three random passwords over the real ones: `prepare` gives `SECRETS_REJECTED`;
    recover; `prepare` succeeds. Records which of SQLSTATE or message text identified the refusal.
  - R6: reseal only `runtime.secret` with a random password (superuser still accepted):
    `prepare` gives `SECRETS_REJECTED`, not an API start failure; recover; serve works.

### PR C: `feat(desktop): backup and restore in Settings` (UI and shell; checked locally per the CI rule)

- `jobs.rs` (from `models.rs`), `backups.rs`, the restore-on-next-open check in `supervise` (a
  worker thread, then `start_runtime` on the main thread), `native::confirm_box`, the
  recover-secrets and pre-upgrade offers (also on a worker thread), `public/splash-restore.html`,
  the new `failure_text` codes.
- `settings/backup.ts`, `backup-panel.tsx`; a node test `tests/backup-view.mjs`, added to
  `scripts/tasks.mjs` and to the node test list in `.github/workflows/ci.yml` as 0058 did.
- Tests: Rust unit tests (every new code has its own `failure_text` arm; `RestoreSource`
  deserializes); `backup-view.mjs` (message map coverage, progress labels, `changes_after`
  wording); the `ai-design-check` rules over the panel; a manual check on an installed build:
  back up, erase, restore through the UI, reopen, sign in again.

---

## 7. Assumptions not verified, and open questions

Unverified:

1. `ALTER DATABASE … RENAME` inside a transaction block (step 13; fallback described).
2. `pg_restore --use-list` into a database prepared by `CREATE DATABASE … OWNER cv_migrator` plus
   the pre-created `cv_ext`/`pg_trgm` reproduces owners, grants, RLS and SECURITY DEFINER owners.
3. `pg_restore --list` reading a stdout-written custom archive from stdin, and `pg_dump` /
   `pg_restore` using binary mode for stdout/stdin on Windows (PostgreSQL 18).
4. `postgres --single` works unelevated, is refused elevated (plan B), honours `-c`, does not echo
   stdin.
5. `contact` correction and `withdraw` are the only live writers of `privacy_scope.revoked_at`
   (the grep finds only `0040…sql:787,799` and their earlier versions in `0036…sql:479,491`).
6. The read-back of step 13 may be served from the cache (limit stated).
7. The exact HTTP sequence for a staff PDF upload in the test helper.
8. Whether psycopg 3.3 reports SQLSTATE 28P01 for a password refused during connection, or only
   the message (section 5 step 1; both are handled).
9. No trigger refuses superuser `UPDATE cv.staff_session SET revoked_at` (step 14.3).

Settled since revision 1: a second process can open the store (`STORAGE_BUSY` is retried);
`requested_at` may be given explicitly; the 0059 role order (D1); `protect_directory` on FAT is
judged by `private()`; there is no admin proof, so no origin header or bearer question.
Settled in revision 3: the splash text no longer depends on a query string (a second static
page); `cv.authority_policies_live(uuid,jsonb,timestamptz)` exists (`0013…sql:56`) and
`policy_revocation` has the column order and primary key the replay uses (`0001_core.sql:53-59`);
`revocation_lock` and `final_authority_check` let a non-`cv_runtime` session insert a revocation
(`0002_commands.sql:41-47`, `0019…sql:16-28`).

Open questions for the project owner:

- **Q1 Encrypting backups.** The backup folder holds personal data in the clear, and anyone can
  restore `database.dump` with `pg_restore` outside the app, which skips the fence. DAT-007's
  "cannot silently restore" therefore holds for restores **through the app** only; the disclosure
  says so. Encrypting with a per-backup AES-GCM key would close this, but a key sealed only with
  DPAPI is lost together with DPAPI (the `recover-secrets` case), which would make every backup
  unreadable exactly when it is needed. It would need a recovery key the admin prints or writes
  down, and an AES library in the payload (only `argon2-cffi` today, `pyproject.toml:16`).
  Recommendation: a later PR with a printed recovery key; until then, disclose.
- **Q3 Restore on a new machine or account.** Needs a store rebind with a per-file hash check and a
  new migration. Not covered; the UI says "chỉ khôi phục tại chỗ".
- **Q4 Retention of admin backups.** Should the app remind the admin to delete backup folders older
  than X days?
- **Q5 Damaged cluster from the UI.** Section 3.7 is a command-line procedure. Should the shell
  offer it natively (a folder picker on `CLUSTER_*` start failures)?

Q2 of revision 1 (`--accept-unsynced-journal`) is decided: section 3.7.

---

## 8. Decisions and rejected critiques

### 8.1 Critique A (data safety and DAT-007)

| # | Point | Decision |
| --- | --- | --- |
| A1 | Concurrent journal writers break `seq`/`prev` | **Accepted.** `erasure-journal.lock` (`LK_LOCK`, ~10 s) around every read-then-write (4.1); tests J3, S4. The chain itself is gone (B-C4). |
| A2 | The journal cannot be rebuilt from the database; a lost journal after an older restore resurrects | **Accepted.** `cv.privacy_fence` in 0059, written by triggers and by replay even for absent subjects; reconcile is a two-way union; the "copy the old journal over it" advice is removed and replaced by repair (4.1); test T1b. |
| A3 | Restore undoes withdrawals and policy revocations made after the backup | **Accepted.** Record kinds `withdrawal` and `policy_revocation`, ids and time only. A deferred trigger tells a withdrawal from a correction. Replay sets `revoked_at` only when NULL and the scope is still processable. Tests A5, A6, T1. |
| A4 | Cleaned snapshot copies and quarantined documents break every backup and restore | **Accepted.** The required-documents filter (section 2 step 5) is used by backup, restore and the pre-upgrade path; a file that vanishes during the copy is accepted when an erasure, cleanup or quarantine explains it, and listed in `absent`; T1 includes both cases. |
| A5 | Merging the backup's journal before the installation check, and cleaning live files before the swap | **Accepted.** Backup records stay in memory until `confirmed` (step 17.1); only tenants of this installation; no live-store write before `confirmed`. The manifest `head` check is dropped with the chain; the journal copy is covered by the manifest sha256. |
| A6 | "Torn last line" loses records; tail truncation and whole-folder rollback go unnoticed | **Partly accepted.** A line is torn only without `\n`; the file is never truncated, a damaged one is set aside and rebuilt; tail truncation is repaired from the fence. The external anchor is **rejected**: the same tools roll HKCU and the profile back, and the case is disclosed with hand restores (4.2). |
| A7 | 5 s window and the unsynced flag | **Accepted.** `pg_notify` + `LISTEN` (60 s fallback); the flag works only with a valid journal file, otherwise `RESTORE_JOURNAL_UNAVAILABLE` (3.7). Q2 closed. |
| A8 | `backup` and `recover-secrets` ignore a pending restore | **Partly accepted.** `backup` refuses with `RESTORE_PENDING`. `recover-secrets` is **not** blocked: with one cluster (B-D4) its scenario B no longer exists, and a pending restore needs working secrets. The 28P01 case is added (`SECRETS_REJECTED`, R5). |
| A9 | No read-back of the destination | **Accepted** with the cache limit stated (step 13); T3. |
| A10 | `upgrade.retire` ignores the journal | **Accepted** (4.4). |
| A11 | `state.json` inside `restore\` | **Accepted.** `data\restore-state.json` (not `state.json`, which holds the ports). |
| A12 | `data\pg` missing between two moves | **Resolved by B-D4** for the normal path (no directory swap); recovery runs before `ensure_roles`. Kept only in the damaged-cluster path (3.7), where `recover_files` puts the old folder back; a downgrade with a pending restore is not supported (PACKAGING 11). |
| A13 | Copies outside the app | **Accepted as disclosure, encryption left to Q1** with the DPAPI-loss conflict and the recovery-key requirement written down. |
| — | "Not personal data" overstated; drop `objects` | **Accepted** (1.3). |
| — | A2 test expectation for `cv_migrator` | **Accepted** (test A2). |

### 8.2 Critique B (fit with the code)

| # | Point | Decision |
| --- | --- | --- |
| D1 | 0059 runs ALTER/CREATE TRIGGER as cv_guard | **Accepted.** Order of `0010…sql`: table changes as owner, functions as cv_guard, triggers after `RESET ROLE` (1.4). |
| D2 | `app_version` in release.json breaks the closed model | **Accepted.** Dropped; `release` copied as is; schema decides. |
| D3 | Quarantined documents break backup and restore | **Accepted**, merged with A4. Simplified: quarantined intents are neither copied nor required, only counted. |
| D4 | Restore into a renamed database instead of a second cluster | **Accepted, with changes.** A staging database plus an atomic rename pair (not `--create`, which needs the final name free and leaves a window with no `cv_manager`); `pg_trgm` pre-created as cv_migrator; `prepare_locked` extracted; recovery before `ensure_roles`. A damaged cluster, which this approach cannot serve, gets its own path (3.7). |
| D5 | Cleanup set `R` too narrow | **Accepted.** Any instance, any state; names that are not 32 hex are skipped. |
| D6 | No live-store writes before the swap | **Accepted.** Objects the restored database still needs after the replay, and the live store lacks, are copied to `data\restore\documents\` at step 14.4 (the backup drive is not needed after it) and published after `confirmed`; the `rolled_back` phase is gone. |
| C1 | Restarting the runtime inside the shell | **Accepted.** Restore on the next open; no `launch()`, no `Mutex`. |
| C2 | Admin proof | **Accepted.** Removed; the Windows account is the boundary. |
| C3 | Pre-upgrade restore from the newer version | **Accepted.** Only `from == head`, offered natively; T5 rewritten. |
| C4 | Hash chain, `seq`, re-chaining | **Accepted.** Damage detection now comes from line validation plus the fence in the database. |
| C5 | Dump via `data\tmp` | **Accepted for backup** (streamed). **Not for restore:** a verified local copy of the dump is still made, so that `pg_restore` reads a file whose hash was just checked, through an `ansi_safe` path on the data volume, and the swap does not depend on the backup drive. (Revision 2 also said the list order needed a seekable archive; a streamed archive has no data offsets either way, so the real rule is "same order, one job", section 2 step 8.) |
| C6 | Moving old secrets aside | **Accepted.** |
| G1 | Migration housekeeping | **Accepted** (1.4, PR A); `ci.yml`/`tasks.mjs` change only with the new node test (PR C). |
| G2 | Fixture cannot drive the commands | **Accepted** (PR B). |
| Fit 1 | `protected` via `private()` | **Accepted.** |
| Fit 2 | Second process opening the store | **Accepted.** `STORAGE_BUSY` retried under `BACKUP_STORAGE_BUSY`; sharing conflict accepted. |
| Fit 3 | Realm comparison guards nothing | **Accepted.** Removed from the manifest and the checks. |
| Fit 4 | `pg_trgm` owner after a superuser restore | **Accepted.** Pre-created as cv_migrator, excluded from the list; checked in T1. |
| Fit 5 | `backup_inspect` window guard | **Accepted.** App window only. |
| Fit 6 | Unsealing on every sync | **Accepted.** Secret cached in `Run`, one LISTEN connection (owned by a listener thread, section 4.2). |

### 8.3 Revision 3: what a second pass against the code changed

| # | Found in revision 2 | Change |
| --- | --- | --- |
| R3-1 | Restore copied every backup document the live store lacked **before** the replay, so the PDFs of people erased after the backup were written to `data\restore\documents\` and, at 17.3, published into the live store until 17.4 deleted them again. | Documents are copied at step 14.4, after the replay, and only keys of the restored database's required set (3.3 step 10, 3.4 step 14). T4 asserts it. |
| R3-2 | Step 14 said `check_documents` compares the store binding with the restored database. It only opens the store (`runtime.py:56-72`); the API binds lazily (`documents.py:125-145`). | Explicit binding comparison, step 14.1. |
| R3-3 | A restore brought back staff sessions signed out after the backup. | Every open session of the restored database is revoked (14.3); the dialog says account changes revert and everyone signs in again. |
| R3-4 | Pre-upgrade restore failed whenever a snapshot copy had been cleaned after the upgrade (the copy has no documents to fall back on). | The restore's required set leaves out intents that `storage_cleanup_eligible_v1` already marks (14.4, 3.6); the remaining rare case is a safe refusal and is stated. |
| R3-5 | "The archive is a seekable local file, so the list order is safe": a custom archive written to a pipe has no data offsets. | Same order, entries only removed, one job; binary stdout/stdin on Windows added to the unverified list (2 step 8, 3.3 step 11, section 7). |
| R3-6 | `restore --request` ran steps that start the cluster, call `ensure_roles` and reconcile, while the app is running. | `--request` does quick read-only checks against the running cluster; `--pending` does the rest (3.1). |
| R3-7 | Backup with the app closed could meet a database below head (new version installed, not yet opened), where `privacy_fence` or this payload's replay does not exist. | `NOT_PREPARED` unless the stored revision is the payload's head (2 step 2). |
| R3-8 | Supervisor: notifications "polled in `_drain_commands`" and the fallback "in `_retire_copy`", which returns early without a pre-upgrade copy; the cached secret was said to exist already. | Listener thread feeding the event queue; `_sync_journal` next to `_retire_copy` in the 60 s block; caching stated as new; test S5 (4.2). |
| R3-9 | Damaged-cluster path: rolling back `staging`/`swapped` would keep the empty initdb database. | When `damaged` is set and the phase is not `confirmed`, recovery and step 15 put `pg.damaged-<time>` back (3.5, 3.7). |
| R3-10 | `restore --pending` as a blocking child in `supervise`, which runs on the main thread in `setup`: the splash would not paint. The splash mode via a query string was unverified. | Worker thread, then `start_runtime` on the main thread; a second static page `splash-restore.html` (1.8, PR C). |
| R3-11 | `SECRETS_REJECTED` looked only at the superuser login, and `cluster.connect` hides the SQLSTATE; a crash between the two secret files leaves only `runtime.secret` stale. | All three logins; `cluster.login_refused` by SQLSTATE or the C-locale message; test R6 (section 5). |
| R3-12 | 17.4 scans the store, which has no listing method. | `LocalFileStorage.keys()` in the foundation, PR B. |
| R3-13 | The replay wrote the fence row before checking its arguments; the 0059 backfill ran as the migrator under FORCE RLS. | Arguments checked first; backfill moved after `SET ROLE cv_guard` (1.4). |
| R3-14 | Probe results were called `present`. | `FileProbe.VALID` / `MISSING` (`document_storage.py:29-31`). |

Points of both critiques re-checked and still rejected, with the reason:

- A6 external anchor (HKCU or a second DPAPI file): rolled back by the same tools that roll the
  data folder back, and it would raise a false alarm on every legitimate restore unless the
  restore managed it too; disclosed instead (4.2).
- A8 blocking `recover-secrets` during a pending restore: with one cluster there is no second set
  of role verifiers to diverge, and finishing or undoing the restore needs working secrets (3.5).
- B-D4 `pg_restore --create`: it needs the final name free, so there would be a moment with no
  `cv_manager`, which is exactly when `ensure_roles` would create an empty one (3.4 step 13).
- B-C5 for restore: kept a local copy of the dump (row C5 above).

## 9. Owner answers (09/12/2026)

- Q1: no encryption in PR B. The Settings panel, the backup's own README text and the operator
  guide state plainly that a backup holds real personal data in the clear and must be kept safe,
  and that restoring it outside the app skips the fence. Encryption with a printed recovery key is
  a later PR.
- Q3: restore on another machine or account stays out of scope; the UI says "chỉ khôi phục tại chỗ".
- Q4: Settings reminds the admin to delete any backup folder it knows of (made by this app) that
  is older than 30 days, since it holds personal data; the app never deletes backup folders itself.
- Q5: restoring onto a damaged cluster is the command-line procedure of section 3.7, documented in
  the operator guide; no button on the startup error dialog.

## 10. As built (PR A and PR B)

PR A (`claude/backup-restore`, #54) built sections 1.3, 1.4 and 4. Where its code differs from
this text, the code is right: `journal.reconcile(layout, port, password, *, full, database)` takes
`full=True` for the start and `full=False` for the running application and backup; its `Outcome`
returns `removed` (file keys to delete) and folds in `pending_files`, the erasure outbox of files
not yet recorded as deleted; and the journal file always exists after the first start, so a
missing file means a lost one.

PR B (`claude/backup-commands`) built sections 1.1, 1.2, 1.5 to 1.7, 2, 3 and 5:

| Module | What |
| --- | --- |
| `standalone/startup.py` | the locks (`serving`, `owning`, `backing_up`), the saved ports, `cluster_up` (secrets, initdb on a first run, start) and `open_database` (roles, the three logins, the copy before an upgrade when asked, migrate, API configuration, document store) |
| `standalone/backup.py` | `backup`, `backup-inspect`, the manifest reader and its checks |
| `standalone/restore.py` | `restore` (`--from`, `--pre-upgrade`, `--request`, `--pending`, `--accept-unsynced-journal`), `restore-state.json`, `recover_files`, `recover_database`, `finish` |
| `standalone/recovery.py` | `recover-secrets`, the SCRAM verifier, single-user mode under a restricted token |
| `standalone/events.py` | progress lines and the test-only `--fail-at` points |
| `cli.py` | `prepare` = `serving` + `prepare_locked`; the four new commands |
| `cv_foundation.document_storage` | `LocalFileStorage.keys()` |

Where the build differs from sections 1 to 5:

1. **`storage_binding` is the live store's identity.** The manifest records
   `LocalFileStorage.root_binding()` of the store at backup time, not the
   `cv.storage_root_binding` row, which the API writes only at the first document request (a
   backup made before it would carry null, and a null could never pass the damaged-cluster rule of
   3.7, because every started installation has a marked store). Restore compares it with the live
   store in both paths. Step 14.1 still compares the restored database's own binding row, when it
   has one, with the live store.
2. **`README.txt`** in every backup folder says, in Vietnamese, that the folder holds real personal
   data unencrypted, that the app never deletes it, that restoring outside the app skips the
   fence, and that a backup restores in place only. The result line carries `"encrypted": false`
   and the same warning as `notice`. Both follow the owner's decision of section 9.
3. **Database-level grants of the staging database:** `REVOKE ALL … FROM PUBLIC`,
   `GRANT CONNECT … TO cv_migrator, cv_runtime` and `GRANT TEMPORARY … TO cv_guard`. The last one
   was missing from 3.3 step 11.
4. **`prepare_locked` stays in `cli.py`;** the part a restore shares with it is
   `startup.open_database`, which `restore` calls at step 14 (with `copy_before_upgrade=False`). The
   locks and the saved ports moved from `cli.py` to `startup.py`, so that `backup` and `restore` do
   not import the command line.
5. **Codes after an undone restore.** `BACKUP_DAMAGED`, `BACKUP_FROM_OTHER_INSTALLATION`,
   `RESTORE_DOCUMENTS_INCOMPLETE` and `RESTORE_NO_ROOM` are reported as they are; any other failure
   before confirmation is `RESTORE_FAILED`, with the original code in `logs\restore.log`. A failure
   in step 17 is the new `RESTORE_UNFINISHED` (the new data is in place; the next start completes
   it), not `RESTORE_ROLLBACK_FAILED`, whose text speaks of undoing.
6. **recover-secrets runs `postgres --single` under a restricted token.** Neither the plain
   subprocess of section 5 step 4 nor plan B: `CreateRestrictedToken` drops Administrators and
   Power Users from a copy of this process's token and `CreateProcessAsUserW` starts the server with
   it, as PostgreSQL's own `restricted_token.c` does for `initdb`. Each role is set by a one-line
   `DO` block that leaves a role not yet created alone; the role name and the verifier are checked
   against fixed patterns first. A log line starting `ERROR:` or `FATAL:` fails the command. The
   verifier is checked against libpq's `PQencryptPasswordConn` in a unit test.
7. **`SECRETS_REJECTED` everywhere.** `cluster.connect` raises it whenever the server refuses a
   password; `open_database` signs in as `cv_migrator` and `cv_runtime` after `ensure_roles`, so a
   stale `runtime.secret` stops `prepare` with this code instead of an API that cannot start.
8. **Publishing at 17.3** first removes a staged entry an earlier attempt left, and an object that
   is present but fails its check, then stages and publishes again.
9. **`restore` stops the cluster when it ends**, successfully or not (the application is closed
   while it runs). `backup` with the application closed stops only a cluster it started.
10. **`backup-inspect`** reports `other_installation` only while the cluster runs (the id is read
    read-only); `changes_after` counts live journal records later than the backup.
11. **The restore result's `documents`** is the size of the restored data's required set
    (step 14.4), not the number of files copied.

Changed after the review of PR B (21 findings):

12. **No staff command receipts in a backup.** `cv.auth_command` holds, per staff command, an
    HMAC keyed by `cv.auth_installation.command_secret` over a payload that contains the new
    account's plaintext password: guessing against it is far quicker than against the argon2
    hashes. `pg_dump` runs with `--exclude-table-data=cv.auth_command`, and step 14 gives the
    restored data a new `command_secret`, so the key in the backup keys nothing that exists.
    README.txt and the notice say the dump holds the staff password hashes (argon2). The
    pre-upgrade copy keeps both: it never leaves the locked data folder.
13. **Network shares.** On a UNC path or a drive whose type is `DRIVE_REMOTE`, the backup writes
    no access list and reports `protected: false`: the server would check a list naming this
    machine's account against its own accounts. Elsewhere, after `protect_directory`, a probe
    file proves this account can still write in the folder; if not, the folder's list is opened
    up so it can be removed, and the backup stops with `BACKUP_DESTINATION_ACL_UNSUPPORTED`.
14. **Journal before its copy.** Step 10's `journal.reconcile` always runs, just before the copy.
15. **Damaged cluster with lost secrets.** When the secrets cannot be read and the cluster does
    not start either (`pg_ctl start` needs no password), `restore` takes the damaged-cluster path
    and seals new passwords for the new cluster. The old secret files are kept as
    `<name>.before-restore` until confirmation; undoing puts them back. When there was no cluster
    folder at all, the state records `fresh` and undoing removes the new cluster.
16. **Every rollback and completion step can run again.** A rollback drops a
    `cv_manager_failed` left by an earlier stop before it renames anything; `finish` drops it
    too. `finish` treats an already removed `pg.damaged-*` as done and reports any failure,
    including one while clearing the phase, as `RESTORE_UNFINISHED`. Undoing a damaged-cluster
    restore that never moved the old folder leaves `data\pg` alone and tolerates a server that
    cannot be stopped.
17. **recover-secrets** starts the cluster once with the ordinary server before single-user
    mode, so an unclean shutdown is replayed there and keeps its progress; a cluster that does not
    start gives `CLUSTER_START_FAILED`, pointing to the restore. Single-user mode may take up to
    an hour.
18. **`BACKUP_IN_PROGRESS`.** `run` refused because `run.lock` is held by a backup of the closed
    application, or a restore, says so instead of `ALREADY_RUNNING`.
19. **Test faults.** `--fail-at` takes a comma-separated list; `raise:<point>` fails the step
    there with an unexpected error instead of ending the process. New points: `rolled-back`
    (between the rollback's rename and its drop) and `finishing` (before the phase is cleared).
20. **Gathered copies are flushed, and `finish` keeps the old data until they are in the
    store** (Codex on PR #56). Each copy in `data\restore\documents` is written, `fsync`ed and
    read back before the phase becomes `confirmed`, and the folder is flushed where Windows
    allows it. `finish` publishes first and drops `cv_manager_previous` only after every copy is
    in the store; a copy that is not whole is fetched again from the backup named in
    `restore-state.json`, and while the backup cannot be reached the restore stays
    `RESTORE_UNFINISHED`. (Round 3 corrected this: `cv_manager_previous` is kept only so that
    nothing is dropped early; no command rolls a confirmed restore back to it. See item 25.)
21. **Documents the backup left out** (Codex on PR #56). The restore keeps the manifest's
    reasons. A required document left out as `invalidated` (quarantined after the snapshot) is
    quarantined in the restored data as `storage_invalidate_v1` does (revision + 1,
    `storage_invalidated_at`), without its audit row, which needs a staff session. One left out
    as `erased` or `cleaned` that the restored data still needs, after the replay, refuses the
    restore with `RESTORE_DOCUMENTS_INCOMPLETE`.
22. **A slow replay is not damage** (second verification, V1 and V2). `recover-secrets` and the
    restore start a stopped cluster with `cluster.start_patiently`: when `pg_ctl` stops waiting
    after 120 s while the server is still replaying its log, the server is waited for (up to an
    hour, until postmaster.pid says `ready`), and only a server that has exited counts as
    `CLUSTER_START_FAILED`. The restore starts the cluster this way before it reads any secret,
    and only a code of `DAMAGE` sends it down the damaged-cluster path; another PostgreSQL
    version or no free port is a refusal, as with readable secrets.
23. **`finish` lets journal and cluster codes through** (V3). Only a failure to remove the
    restore folder, a storage error or a database error becomes `RESTORE_UNFINISHED`; the
    storage code is logged.
24. **Single-user mode on an elevated account** (CI on PR #56). An elevated administrator's
    token gives its default access list to Administrators and SYSTEM only; with Administrators
    disabled, `postgres --single` could not open its own objects and died with 0xC0000142
    before writing anything. The restricted token now gets the user added to its default access
    list, as PostgreSQL's `AddUserToTokenDacl` does for `pg_ctl` and `initdb`. A failed Windows
    call or exit code is logged with the step in `logs\recover-secrets.log`. A unit test puts an
    elevated token's default list on the restricted token and shows both the failure and the
    fix on an ordinary account.
25. **Finishing a confirmed restore** (round 3, W1 to W3). `finish` publishes every document
    the restored data requires (`REQUIRED_NOW`) that the store lacks, not only the copies the
    folder happens to hold: a copy that is missing or not whole is fetched again from the
    backup. `restore-state.json` records the SHA-256 of the backup's manifest, so
    `restore --from <folder>` on a confirmed restore recognises the same backup at a new path
    (another drive letter), records it, and completes the restore; `cv_manager_previous` is
    kept until then only so that nothing is dropped early, not as a way back. The folder flush
    reports failure. A drive that cannot be read or written while a document or the dump is
    copied gives the new, retryable `RESTORE_COPY_FAILED`; `BACKUP_DAMAGED` stays for bytes
    whose digest does not match.
26. **Round 4 (X1, X2).** A backup file gone between the check and its copy is a drive gone:
    `RESTORE_COPY_FAILED`, not `RESTORE_DOCUMENTS_INCOMPLETE`. When `finish` finds a required
    document neither in the store nor whole in `data\restore\documents`, and the backup does
    not hold it (the copy made before an upgrade holds no documents; a backup's manifest may
    list it as left out), the document is quarantined as `storage_invalidate_v1` does and noted
    in `logs\restore.log`, instead of keeping the restore unfinished for ever. A document the
    backup holds is still fetched again, and `RESTORE_UNFINISHED` still waits for a backup that
    cannot be read.

The `[UNVERIFIED]` items of section 7, as the PR B tests settled them on this machine (Windows 11,
PostgreSQL 18, not elevated):

1. `ALTER DATABASE … RENAME` runs inside a transaction block, and a failing second rename leaves
   the first undone (D1, in `test_interrupted_backups_and_restores_leave_the_old_data_or_the_new`).
2. `pg_restore --use-list` into the prepared staging database reproduces owners, access lists, RLS,
   FORCE RLS, definer rights, policies, triggers and the `pg_trgm` owner: the fingerprint of T1 is
   equal.
3. A custom archive streamed from `pg_dump`'s stdout restores, and `pg_restore --list` reads it from
   stdin (T1, the backup crash points).
4. Single-user mode under the restricted token works unelevated. Elevated it is expected to work
   for the same reason `pg_ctl` and `initdb` do; the GitHub runner is the first elevated run.
6. The cache limit of the read-back stays as stated.
8. psycopg 3.3.6 gives **no SQLSTATE** for a password refused while connecting; the C-locale
   message "password authentication failed" is what identifies it (checked against the test
   cluster). A role that does not exist is reported the same way.
9. No trigger refuses the superuser's `UPDATE cv.staff_session SET revoked_at=…` (T1: every session
   of the restored data is revoked and the old token answers 401).

Items 5 and 7 are not changed by PR B (5 belongs to PR A; 7 did not arise, documents being put in
the store directly by the tests).

Tests as built:

- `tests/standalone/test_backup_restore.py`: T1 with T7 (no password in any log, output or the
  manifest) and the session check of T4; T1b; T4 with the backup crash points (`dumped`,
  `written`, `--damage-after-write`) and D1; T2 with T5; T3 with T6 and T8, plus `backup-inspect
  --verify`; T9. T6 holds `backup.lock` in the test process instead of starting two backups at
  once. Documents are written to the store and `cv.file_intent` directly, as PR A's tests do, not
  through the upload API; a "cleaned" document is a finalized intent with a `storage_cleanup` row.
- `tests/standalone/test_recover_secrets.py`: R1 to R6 in one installation.
- `tests/python/test_standalone_backup.py`: the manifest reader, damage detection, the journal copy,
  the destination rules, `RESTORE_PENDING`, the sweep of `.partial` folders, `restore-state.json`,
  `restore-request.json`, the list filter for `pg_trgm`, the SCRAM verifier against libpq, the
  single-user statement checks, the refused-login classification.
- `tests/python/test_document_storage.py`: `keys()` lists staged, partial and published keys,
  skips other names, and answers `STORAGE_BUSY` while a writer holds the namespace lock.

Not in PR B: the Settings panel, `BACKUP_MESSAGES`, the shell's restore-on-next-open and the
native offers (PR C). The command-line procedure for an administrator is in section 8 of the
operator guide (`docs/guide/HUONG_DAN_VAN_HANH.md`), the technical one in PACKAGING section 11.

PR C (`claude/backup-settings`) built sections 1.8 and 1.9. Where it differs:

1. **`jobs.rs`** holds the one-job slot, the worker and the command line shared by the model
   pack and backups; `models.rs` keeps only its event names and codes. `Job::start` takes the
   command, an event sender and a callback for a successful result, so the slot is unit-tested
   without a window. Every runtime command now gets `--postgres-bin` when the shell has one
   (development runs); the model commands ignore it.
2. **One restore command, `backup_restore(folder)`.** No `RestoreSource` enum and no
   `accept_unsynced_journal`: the panel never offers the pre-upgrade copy (1.9) and never the
   damaged-cluster flag (section 9, Q5). The irreversible confirmation is a native Yes/No box
   (`native::confirm_box`, No by default) naming the backup folder and what is replaced, shown
   before `restore --request`; the panel has no checkbox dialog.
3. **No native offers for `recover-secrets` or the pre-upgrade copy** on a start failure. Both
   stay command-line procedures of the operator guide, section 8, as the damaged cluster does.
4. **The 30-day reminder** reads `data\backup-history.json`, to which the shell appends each
   backup made from the panel: folder, time and the serial number of the volume it is on, which
   the drive is given at most 2 s to tell. When Settings asks, each drive or share is asked once,
   all at once, for at most 2 s. An entry is forgotten only when the volume that held it answers
   and its `manifest.json` is gone (the admin deleted it); one whose drive does not answer (an
   unplugged USB drive, a share that is down), or whose letter another stick has now, is listed
   with `reachable: false` and still reminded of, with a line asking to plug the drive in. An
   entry without a volume (an earlier version did not record it) is never forgotten until its
   backup is seen once, which records it. Backups made with the command line are not reminded of.
5. **Restore at the next open:** the splash `splash-restore.html` is its own window (`restore`);
   when `restore --pending` ends, the ordinary splash opens, the restore window closes, the
   runtime starts, and a native box says what happened. A failed restore's box starts with the
   state it left (`backups::restore_failure_lead`, tested over the codes): `RESTORE_UNFINISHED`
   says the data was already replaced and the restore is not finished (the start finishes it, or
   stops until the backup drive is back); `RESTORE_ROLLBACK_FAILED` says the start will try to
   put the old data back; a lock code (`ALREADY_RUNNING`, `API_ALREADY_RUNNING`, `BACKUP_BUSY`,
   `BACKUP_IN_PROGRESS`) or `RUNTIME_START_FAILED` says the request was kept for the next open.
   Only a refusal before the swap, or an undone restore, says the application opens on the
   current data. The code's own text from `failure_text` follows.
6. **A screen opened later sees what it missed.** The job keeps its last progress line and how
   the last job ended; `backup_status` returns them (`progress`, `last`), so the panel shows the
   stage of a running backup and the result or error of one that ended while Settings was
   closed. The check of a backup folder (`backup-inspect --verify`) runs one at a time
   (`BACKUP_CHECK_BUSY`) and its answer is kept (`checking`, `inspection`); a screen opened during
   it waits for it instead of hashing the drive again. A path that is not a full path gives
   `BACKUP_SOURCE_INVALID` for a check or a restore.
