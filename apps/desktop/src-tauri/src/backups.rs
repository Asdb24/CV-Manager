//! Backup and restore from the Settings panel (admin only, an installed copy).
//!
//! All the work is `python -m cv_api.standalone backup | backup-inspect | restore` (apps/api/
//! src/cv_api/standalone/backup.py and restore.py, under test there). A backup runs in the
//! background (jobs.rs) and reports `backup-progress` {stage, done, total} and `backup-done`
//! {ok, code, result}. A restore is only requested here (`restore --request`, quick checks);
//! the application then closes, and the next open runs `restore --pending` before the runtime
//! starts (main.rs). The application never deletes a backup: it only remembers the folders it
//! made, so that Settings can remind the administrator to delete old ones.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, Prefix};
use std::sync::mpsc::channel;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State, WebviewWindow};

use crate::jobs::{self, Kind};
use crate::runtime::Paths;
use crate::{native, Shell, TITLE};

/// The one backup that may run at a time.
pub const KIND: Kind = Kind {
    progress: "backup-progress",
    done: "backup-done",
    busy: "BACKUP_BUSY",
    unavailable: "BACKUP_UNAVAILABLE",
    cancelled: "BACKUP_CANCELLED",
};

/// Written by `restore --request` in the data folder; its presence at start means "restore".
const REQUEST: &str = "restore-request.json";
/// The backup folders this application made and the volume each is on, for the reminder to
/// delete old ones.
const HISTORY: &str = "backup-history.json";
/// More than anyone keeps; the oldest are forgotten first.
const HISTORY_LIMIT: usize = 500;
/// How long a drive or a network share may take to answer before it counts as unplugged.
const ROOT_WAIT: Duration = Duration::from_secs(2);
/// One reader-then-writer of the history at a time (the end of a backup, a status).
static HISTORY_LOCK: Mutex<()> = Mutex::new(());

const RESTORE_CONFIRM: &str = "Khôi phục dữ liệu từ bản sao lưu này?\n\n{folder}\n\n\
Toàn bộ dữ liệu hiện tại (hồ sơ, CV, tài khoản, phiên đăng nhập) sẽ bị thay bằng dữ liệu lúc \
sao lưu. Mọi việc làm sau thời điểm đó sẽ mất, kể cả tài khoản mới, mật khẩu đã đặt lại, mật \
khẩu đã tự đổi hay tài khoản đã khóa; hãy làm lại sau khi khôi phục. Mật khẩu cũ (kể cả mật \
khẩu đã đặt lại hoặc đã tự đổi vì bị lộ) sẽ dùng được trở lại: trước khi khôi phục, ghi lại \
những tài khoản đã đặt lại hoặc tự đổi mật khẩu sau thời điểm sao lưu để đặt lại hoặc đổi lại \
lần nữa. Những lần xóa ứng viên, rút đồng ý, thu hồi \
chính sách, và những tin nhắn, thông báo quản trị viên đã xóa sau thời điểm đó thì không mất: \
ứng dụng làm lại chúng, nên tin nhắn và thông báo đã xóa không quay lại.\n\n\
Ứng dụng sẽ đóng ngay. Lần mở sau, ứng dụng khôi phục rồi mọi người đăng nhập lại. Ứng dụng \
không có nút hoàn tác việc này.";
const RESTORE_CLOSING: &str = "Đã ghi yêu cầu khôi phục. Ứng dụng sẽ đóng bây giờ.\n\n\
Hãy mở lại ứng dụng để khôi phục. Việc này có thể mất vài phút; đừng tắt máy trong lúc đó.";
const RESTORED: &str = "Đã khôi phục dữ liệu như lúc sao lưu. Mọi người cần đăng nhập lại.\n\n\
Những thay đổi tài khoản sau thời điểm sao lưu (tài khoản mới, mật khẩu đã đặt lại, mật khẩu \
đã tự đổi, tài khoản đã khóa) cần làm lại. Hãy đặt lại hoặc đổi lại lần nữa mật khẩu của những \
tài khoản đã đặt lại hoặc tự đổi sau thời điểm sao lưu, nhất là mật khẩu từng bị lộ.";
const RESTORE_ROLLED_BACK: &str = "Lần khôi phục trước dừng giữa chừng nên ứng dụng đã đưa dữ \
liệu cũ về, chưa khôi phục từ bản sao lưu. Dữ liệu hiện tại được giữ nguyên.";

/// A folder typed in the panel, as the runtime gets it: a full path on a drive or a network
/// share. A relative path would be read against the installation folder, a device path
/// (`\\?\`, `\\.\`) is not a place for backups, and a value starting with `-` would be read
/// as an option.
pub fn checked_folder(text: &str, code: &str) -> Result<String, String> {
    let folder = text.trim();
    let device = folder.starts_with(r"\\?\")
        || folder.starts_with(r"\\.\")
        || folder.starts_with("//?/")
        || folder.starts_with("//./");
    if folder.is_empty()
        || folder.len() > 4096
        || folder.chars().any(char::is_control)
        || device
        || !Path::new(folder).is_absolute()
    {
        return Err(code.into());
    }
    Ok(folder.to_string())
}

pub fn backup_arguments(folder: &str) -> Vec<String> {
    vec!["backup".into(), "--to".into(), folder.into()]
}

pub fn inspect_arguments(folder: &str, verify: bool) -> Vec<String> {
    let mut list = vec!["backup-inspect".into(), "--from".into(), folder.into()];
    if verify {
        list.push("--verify".into());
    }
    list
}

/// The request the next open carries out. Never `--accept-unsynced-journal`: the database is
/// readable while the application runs, and a damaged one is the operator guide's procedure.
pub fn request_arguments(folder: &str) -> Vec<String> {
    vec![
        "restore".into(),
        "--request".into(),
        "--from".into(),
        folder.into(),
    ]
}

fn read_history(data: &Path) -> Vec<Value> {
    fs::read(data.join(HISTORY))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .and_then(|value| value["backups"].as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(|item| item["folder"].is_string() && item["created"].is_string())
        .collect()
}

fn write_history(data: &Path, items: &[Value]) {
    let target = data.join(HISTORY);
    let pending = data.join(format!("{HISTORY}.new"));
    if let Ok(bytes) = serde_json::to_vec_pretty(&json!({ "backups": items })) {
        if fs::write(&pending, bytes).is_ok() {
            let _ = fs::rename(&pending, &target);
        }
    }
}

/// The drive (`E:\`) or the network share (`\\server\share\`) a folder is on.
pub fn volume_root(folder: &str) -> Option<String> {
    match Path::new(folder).components().next()? {
        Component::Prefix(prefix) => {
            let text = prefix.as_os_str().to_string_lossy();
            Some(format!("{}\\", text.trim_end_matches(['\\', '/'])))
        }
        _ => None,
    }
}

/// Whether a root is a network share, which its name tells for good. A drive letter goes to the
/// next USB stick.
fn is_share(root: &str) -> bool {
    matches!(
        Path::new(root).components().next(),
        Some(Component::Prefix(prefix))
            if matches!(prefix.kind(), Prefix::UNC(..) | Prefix::VerbatimUNC(..))
    )
}

/// The roots among `roots` that answer within `wait`, all asked at once, each with the serial
/// number of the volume there now. A drive that is unplugged, or a share whose server is down,
/// does not hold the caller past `wait`.
fn volumes(roots: HashSet<String>, wait: Duration) -> HashMap<String, Option<u32>> {
    let (sender, receiver) = channel();
    for root in roots {
        let sender = sender.clone();
        thread::spawn(move || {
            if Path::new(&root).is_dir() {
                let serial = native::volume_serial(&root);
                let _ = sender.send((root, serial));
            }
        });
    }
    drop(sender);
    let deadline = Instant::now() + wait;
    let mut found = HashMap::new();
    while let Ok((root, serial)) =
        receiver.recv_timeout(deadline.saturating_duration_since(Instant::now()))
    {
        found.insert(root, serial);
    }
    found
}

/// Adds the backup a `backup` result line names to the history, with the volume it is on.
/// Only that one is asked, for at most ROOT_WAIT, so the end of a backup is not held up; the
/// other entries stay as they are. The write goes through a `.new` file and a rename.
pub fn remember(data: &Path, result: &Value) {
    let (Some(folder), Some(created)) = (
        result["backup"]["folder"].as_str(),
        result["backup"]["created"].as_str(),
    ) else {
        return;
    };
    let volume = volume_root(folder)
        .and_then(|root| volumes(HashSet::from([root.clone()]), ROOT_WAIT).remove(&root))
        .flatten();
    let _one = HISTORY_LOCK.lock();
    let mut items: Vec<Value> = read_history(data)
        .into_iter()
        .filter(|item| item["folder"] != folder)
        .collect();
    items.push(json!({ "folder": folder, "created": created, "volume": volume }));
    let skip = items.len().saturating_sub(HISTORY_LIMIT);
    write_history(data, &items[skip..]);
}

/// The backups this application made, each with `present`, `reachable` and `root`. `present`
/// is whether `root` answered within `wait`; `reachable` is whether the backup's manifest was
/// found there. A backup is forgotten when its volume answers and its manifest is gone: when
/// its recorded volume serial matches, or, with a serial not recorded or not told now, when it
/// lies on a share or on `data`'s own drive (which cannot be swapped for another). Any other
/// that is not found is kept as not reachable, since another USB stick may have that letter. An
/// entry without a volume (made
/// before volumes were recorded, or when the drive did not tell) gets one when its backup is
/// seen.
pub fn known_within(data: &Path, wait: Duration) -> Vec<Value> {
    let data_root = volume_root(&data.to_string_lossy());
    known_with_root(data, data_root.as_deref(), wait)
}

fn known_with_root(data: &Path, data_root: Option<&str>, wait: Duration) -> Vec<Value> {
    let items = {
        let _one = HISTORY_LOCK.lock();
        read_history(data)
    };
    let roots = items
        .iter()
        .filter_map(|item| item["folder"].as_str().and_then(volume_root))
        .collect();
    let up = volumes(roots, wait);
    let mut listed = Vec::new();
    let mut gone = HashSet::new();
    let mut seen = HashMap::new();
    for item in items {
        let folder = item["folder"].as_str().unwrap_or_default().to_string();
        let Some(root) = volume_root(&folder) else {
            gone.insert(folder);
            continue;
        };
        let answered = up.get(&root);
        let present = answered.is_some();
        let serial = answered.copied().flatten();
        let reachable = present && Path::new(&folder).join("manifest.json").is_file();
        let recorded = item["volume"].as_u64();
        let same_volume = match (recorded, serial) {
            (Some(before), Some(now)) => before == u64::from(now),
            _ => is_share(&root) || data_root.is_some_and(|here| root.eq_ignore_ascii_case(here)),
        };
        if present && !reachable && same_volume {
            gone.insert(folder);
            continue;
        }
        if let Some(id) = serial.filter(|&s| reachable && recorded != Some(u64::from(s))) {
            seen.insert(folder.clone(), id);
        }
        listed.push(json!({
            "folder": folder,
            "created": item["created"],
            "present": present,
            "reachable": reachable,
            "root": root,
        }));
    }
    if !gone.is_empty() || !seen.is_empty() {
        let _one = HISTORY_LOCK.lock();
        let kept: Vec<Value> = read_history(data)
            .into_iter()
            .filter(|item| !item["folder"].as_str().is_some_and(|f| gone.contains(f)))
            .map(|mut item| {
                if let Some(serial) = item["folder"].as_str().and_then(|f| seen.get(f)) {
                    item["volume"] = json!(serial);
                }
                item
            })
            .collect();
        write_history(data, &kept);
    }
    listed
}

pub fn known(data: &Path) -> Vec<Value> {
    known_within(data, ROOT_WAIT)
}

pub fn restore_requested(paths: &Paths) -> bool {
    paths.data.join(REQUEST).is_file()
}

/// `restore --pending`, at an open of the application, before the runtime starts.
pub fn run_pending(paths: &Paths) -> Result<Value, String> {
    let arguments = ["restore".to_string(), "--pending".to_string()];
    jobs::ask(
        jobs::command(paths, &arguments),
        "RUNTIME_START_FAILED",
        "RESTORE_FAILED",
    )
}

/// The first sentence of the box after a restore at this open that did not complete, by what
/// state it left: the data replaced but not finished, a stop half-way that the start undoes, a
/// request not run yet (kept for the next open), or a refusal or an undo that left the data
/// as it was.
pub fn restore_failure_lead(code: &str) -> &'static str {
    match code {
        "RESTORE_UNFINISHED" => {
            "Dữ liệu đã được thay bằng bản sao lưu nhưng khôi phục chưa hoàn tất."
        }
        "RESTORE_ROLLBACK_FAILED" => {
            "Khôi phục dừng giữa chừng. Ứng dụng sẽ thử đưa dữ liệu cũ về khi mở."
        }
        "ALREADY_RUNNING"
        | "API_ALREADY_RUNNING"
        | "BACKUP_BUSY"
        | "BACKUP_IN_PROGRESS"
        | "RUNTIME_START_FAILED" => {
            "Chưa chạy khôi phục. Yêu cầu khôi phục được giữ lại và sẽ chạy ở lần mở sau."
        }
        _ => "Chưa khôi phục được từ bản sao lưu. Ứng dụng sẽ mở tiếp với dữ liệu hiện tại.",
    }
}

/// What the person is told after the restore that ran at this open.
pub fn restored_text() -> &'static str {
    RESTORED
}

/// What the person is told when an interrupted restore was undone at this start.
pub fn restore_rolled_back_text() -> &'static str {
    RESTORE_ROLLED_BACK
}

/// The check of a backup folder (`backup-inspect --verify`, minutes on a large backup): one at
/// a time, and kept with its answer, so that a screen opened again shows it instead of
/// hashing the same drive twice.
#[derive(Default)]
pub struct Inspections {
    state: Mutex<Inspected>,
}

#[derive(Default)]
struct Inspected {
    /// The folder being checked now.
    running: Option<String>,
    /// The last check: {folder, result} or {folder, code}.
    last: Option<Value>,
}

/// Clears the running check however the check ends.
struct Checking<'a>(&'a Inspections);

impl Drop for Checking<'_> {
    fn drop(&mut self) {
        if let Ok(mut state) = self.0.state.lock() {
            state.running = None;
        }
    }
}

impl Inspections {
    /// Runs `check` for `folder` unless another check runs, and keeps its answer.
    pub fn run(
        &self,
        folder: &str,
        check: impl FnOnce() -> Result<Value, String>,
    ) -> Result<Value, String> {
        {
            let mut state = self
                .state
                .lock()
                .map_err(|_| "BACKUP_UNAVAILABLE".to_string())?;
            if state.running.is_some() {
                return Err("BACKUP_CHECK_BUSY".into());
            }
            state.running = Some(folder.to_string());
        }
        let _checking = Checking(self);
        let answer = check();
        if let Ok(mut state) = self.state.lock() {
            state.last = Some(match &answer {
                Ok(result) => json!({ "folder": folder, "result": result }),
                Err(code) => json!({ "folder": folder, "code": code }),
            });
        }
        answer
    }

    /// The folder being checked now, and the last check.
    pub fn snapshot(&self) -> (Option<String>, Option<Value>) {
        self.state
            .lock()
            .map(|state| (state.running.clone(), state.last.clone()))
            .unwrap_or_default()
    }
}

/// The gate before an in-place restore, in order: nothing else may be cut off by the close,
/// the person must say Yes, and only then is the request written. A box that cannot be shown
/// is a refusal, never a Yes.
pub fn request_restore(
    backup_busy: bool,
    models_busy: bool,
    confirm: impl FnOnce() -> Result<bool, String>,
    request: impl FnOnce() -> Result<Value, String>,
) -> Result<Value, String> {
    if backup_busy {
        return Err("BACKUP_BUSY".into());
    }
    if models_busy {
        return Err("MODELS_BUSY".into());
    }
    if !confirm()? {
        return Err("RESTORE_CANCELLED".into());
    }
    request()
}

/// Runs `action` on the main thread (where native dialogs belong) and waits.
pub(crate) fn on_main<T: Send + 'static>(
    app: &AppHandle,
    unavailable: &str,
    action: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    let (sender, receiver) = channel();
    app.run_on_main_thread(move || {
        let _ = sender.send(action());
    })
    .map_err(|_| unavailable.to_string())?;
    receiver.recv().map_err(|_| unavailable.to_string())
}

/// Whether a backup runs and how far it is, how the last one ended, the backups made here
/// (for the reminder to delete old ones), and the check of a backup folder.
#[tauri::command]
pub async fn backup_status(
    window: WebviewWindow,
    shell: State<'_, Shell>,
) -> Result<Value, String> {
    let paths = shell.paths_for(&window, "BACKUP")?;
    let data = paths.data.clone();
    let backups = tauri::async_runtime::spawn_blocking(move || known(&data))
        .await
        .map_err(|_| "BACKUP_UNAVAILABLE".to_string())?;
    let (checking, inspection) = shell.inspections.snapshot();
    // Read last, so a backup that ends after this answer still sends its `backup-done`.
    let job = shell.backups.snapshot();
    Ok(json!({
        "backups": backups,
        "busy": job.running,
        "progress": job.progress,
        "last": job.last,
        "checking": checking,
        "inspection": inspection,
    }))
}

/// The backups in a folder (one backup, or a folder holding several); `verify` hashes every
/// file, which takes a while.
#[tauri::command]
pub async fn backup_inspect(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    folder: String,
    verify: bool,
) -> Result<Value, String> {
    let paths = shell.paths_for(&window, "BACKUP")?;
    let folder = checked_folder(&folder, "BACKUP_SOURCE_INVALID")?;
    let inspections = Arc::clone(&shell.inspections);
    tauri::async_runtime::spawn_blocking(move || {
        inspections.run(&folder, || {
            jobs::ask(
                jobs::command(&paths, &inspect_arguments(&folder, verify)),
                "BACKUP_UNAVAILABLE",
                "BACKUP_FAILED",
            )
        })
    })
    .await
    .map_err(|_| "BACKUP_UNAVAILABLE".to_string())?
}

/// Makes a backup into `folder`, in the background.
#[tauri::command]
pub fn backup_create(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    app: AppHandle,
    folder: String,
) -> Result<(), String> {
    let paths = shell.paths_for(&window, "BACKUP")?;
    let folder = checked_folder(&folder, "BACKUP_DESTINATION_INVALID")?;
    let data = paths.data.clone();
    shell.backups.start(
        jobs::command(&paths, &backup_arguments(&folder)),
        move |name, value| {
            let _ = app.emit(name, value);
        },
        move |result| remember(&data, result),
    )
}

/// Stops the running backup; it leaves no backup behind (its `.partial` folder is swept by
/// the next backup into the same place).
#[tauri::command]
pub fn backup_cancel(window: WebviewWindow, shell: State<'_, Shell>) -> Result<(), String> {
    shell.paths_for(&window, "BACKUP")?;
    shell.backups.cancel();
    Ok(())
}

/// Asks to restore `folder` at the next open: a native confirmation that names what will be
/// replaced, the quick checks of `restore --request`, then the application closes.
#[tauri::command]
pub async fn backup_restore(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    app: AppHandle,
    folder: String,
) -> Result<Value, String> {
    let paths = shell.paths_for(&window, "BACKUP")?;
    let folder = checked_folder(&folder, "BACKUP_SOURCE_INVALID")?;
    // Closing the application would stop either job half-way.
    let backup_busy = shell.backups.running();
    let models_busy = shell.models.running();
    let owner = window.hwnd().map(|handle| handle.0 as isize).unwrap_or(0);
    let text = RESTORE_CONFIRM.replace("{folder}", &folder);
    let asking = app.clone();
    // Off the async runtime's threads: the box waits for the person.
    let answer = tauri::async_runtime::spawn_blocking(move || {
        request_restore(
            backup_busy,
            models_busy,
            || {
                on_main(&asking, "BACKUP_UNAVAILABLE", move || {
                    native::confirm_box(owner, TITLE, &text)
                })
            },
            || {
                jobs::ask(
                    jobs::command(&paths, &request_arguments(&folder)),
                    "BACKUP_UNAVAILABLE",
                    "BACKUP_FAILED",
                )
            },
        )
    })
    .await
    .map_err(|_| "BACKUP_UNAVAILABLE".to_string())??;
    let closing = app.clone();
    app.run_on_main_thread(move || {
        native::info_box(owner, TITLE, RESTORE_CLOSING);
        // The runtime stops in order on the way out (RunEvent::Exit in main.rs).
        closing.exit(0);
    })
    .map_err(|_| "BACKUP_UNAVAILABLE".to_string())?;
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::{
        backup_arguments, checked_folder, inspect_arguments, known_within, remember,
        request_arguments, request_restore, volume_root, Inspections, HISTORY,
    };
    use serde_json::{json, Value};
    use std::cell::Cell;
    use std::fs;
    use std::path::Path;
    use std::time::Duration;

    const WAIT: Duration = Duration::from_secs(2);

    #[test]
    fn folders_must_be_full_paths() {
        for good in [
            r"E:\Sao lưu CV Manager",
            r"  E:\Sao lưu  ",
            "E:/Sao lưu",
            r"\\máy-chủ\chia sẻ\Sao lưu",
            r"E:\Sao lưu\cv-backup-20261209-153012",
        ] {
            assert_eq!(
                checked_folder(good, "X"),
                Ok(good.trim().to_string()),
                "{good}"
            );
        }
        for bad in [
            "",
            "   ",
            "Sao lưu",
            r"..\data",
            r"\Sao lưu",
            "E:Sao lưu",
            "--pending",
            r"\\?\E:\Sao lưu",
            r"\\.\PhysicalDrive0",
            "E:\\Sao\nlưu",
            "E:\\Sao\u{0}lưu",
        ] {
            assert_eq!(
                checked_folder(bad, "BACKUP_NOT_FOUND"),
                Err("BACKUP_NOT_FOUND".to_string()),
                "{bad:?}"
            );
        }
        assert!(checked_folder(&format!("E:\\{}", "a".repeat(5000)), "X").is_err());
    }

    #[test]
    fn each_action_builds_its_own_command() {
        assert_eq!(backup_arguments(r"E:\B"), ["backup", "--to", r"E:\B"]);
        assert_eq!(
            inspect_arguments(r"E:\B", false),
            ["backup-inspect", "--from", r"E:\B"]
        );
        assert_eq!(
            inspect_arguments(r"E:\B", true),
            ["backup-inspect", "--from", r"E:\B", "--verify"]
        );
        let request = request_arguments(r"E:\B\cv-backup-1");
        assert_eq!(
            request,
            ["restore", "--request", "--from", r"E:\B\cv-backup-1"]
        );
        assert!(!request.iter().any(|a| a == "--accept-unsynced-journal"));
    }

    #[test]
    fn a_folder_is_on_a_drive_or_a_share() {
        assert_eq!(
            volume_root(r"E:\Sao lưu\cv-backup-1").as_deref(),
            Some(r"E:\")
        );
        assert_eq!(volume_root("E:/Sao lưu").as_deref(), Some(r"E:\"));
        assert_eq!(
            volume_root(r"\\máy\chia sẻ\Sao lưu").as_deref(),
            Some(r"\\máy\chia sẻ\")
        );
        assert_eq!(volume_root("Sao lưu"), None);
    }

    /// A drive letter with nothing behind it, as an unplugged USB drive.
    fn absent_drive() -> String {
        ('D'..='Z')
            .rev()
            .map(|letter| format!("{letter}:\\"))
            .find(|root| !Path::new(root).exists())
            .expect("a free drive letter")
    }

    #[test]
    fn the_history_keeps_every_backup_until_its_folder_is_seen_gone() {
        let root = std::env::temp_dir().join(format!("cv-backup-history-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let data = root.join("dữ liệu");
        fs::create_dir_all(&data).unwrap();
        let folder = |name: &str| {
            let path = root.join(name);
            fs::create_dir_all(&path).unwrap();
            fs::write(path.join("manifest.json"), b"{}").unwrap();
            path.to_string_lossy().into_owned()
        };
        let result = |folder: &str, created: &str| json!({ "backup": { "folder": folder, "created": created, "documents": 1 } });
        let (first, second) = (folder("cv-backup-1"), folder("cv-backup-2"));
        let unplugged = format!("{}Sao lưu\\cv-backup-0", absent_drive());
        assert!(known_within(&data, WAIT).is_empty());
        remember(&data, &result(&unplugged, "2026-09-01T08:00:00+00:00"));
        remember(&data, &result(&first, "2026-10-01T08:00:00+00:00"));
        remember(&data, &result(&second, "2026-12-01T08:00:00+00:00"));
        // The same folder twice is one entry; a result without a folder changes nothing.
        remember(&data, &result(&second, "2026-12-01T08:00:00+00:00"));
        remember(&data, &json!({ "backup": null }));
        let listed = known_within(&data, WAIT);
        assert_eq!(listed.len(), 3);
        assert_eq!(listed[0]["folder"], unplugged.as_str());
        assert_eq!(listed[0]["present"], false);
        assert_eq!(listed[0]["reachable"], false);
        assert_eq!(listed[0]["root"], absent_drive().as_str());
        assert_eq!(listed[1]["folder"], first.as_str());
        assert_eq!(listed[1]["present"], true);
        assert_eq!(listed[1]["reachable"], true);
        assert_eq!(listed[1]["created"], "2026-10-01T08:00:00+00:00");
        // Deleted by the administrator, on a drive that answers: forgotten. Unplugged: kept,
        // through the reading above and through later backups.
        fs::remove_dir_all(&first).unwrap();
        let third = folder("cv-backup-3");
        remember(&data, &result(&third, "2026-12-10T08:00:00+00:00"));
        let listed = known_within(&data, WAIT);
        let folders: Vec<&str> = listed.iter().filter_map(|i| i["folder"].as_str()).collect();
        assert_eq!(
            folders,
            [unplugged.as_str(), second.as_str(), third.as_str()]
        );
        assert_eq!(listed[0]["present"], false);
        assert_eq!(listed[0]["reachable"], false);
        assert_eq!(listed[1]["present"], true);
        assert_eq!(listed[1]["reachable"], true);
        assert_eq!(listed[2]["present"], true);
        assert_eq!(listed[2]["reachable"], true);
        let text = fs::read_to_string(data.join(HISTORY)).unwrap();
        assert!(!text.contains("cv-backup-1"));
        assert!(text.contains("cv-backup-0"));
        // A damaged history is read as empty, not as an error.
        fs::write(data.join(HISTORY), b"{not json").unwrap();
        assert!(known_within(&data, WAIT).is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    /// The entries of the history file, as they are stored.
    fn stored(data: &Path) -> Vec<Value> {
        let text = fs::read_to_string(data.join(HISTORY)).unwrap();
        let value: Value = serde_json::from_str(&text).unwrap();
        value["backups"].as_array().unwrap().clone()
    }

    fn store(data: &Path, items: &[Value]) {
        fs::write(data.join(HISTORY), json!({ "backups": items }).to_string()).unwrap();
    }

    /// (folder, present, reachable) of each backup listed.
    fn summary(listed: &[Value]) -> Vec<(String, bool, bool)> {
        listed
            .iter()
            .map(|item| {
                (
                    item["folder"].as_str().unwrap().to_string(),
                    item["present"].as_bool().unwrap(),
                    item["reachable"].as_bool().unwrap(),
                )
            })
            .collect()
    }

    fn seen(data: &Path) -> Vec<(String, bool, bool)> {
        summary(&known_within(data, WAIT))
    }

    fn seen_with_root(data: &Path, data_root: Option<&str>) -> Vec<(String, bool, bool)> {
        summary(&super::known_with_root(data, data_root, WAIT))
    }

    #[test]
    fn a_backup_is_forgotten_only_from_the_drive_that_held_it() {
        let root = std::env::temp_dir().join(format!("cv-backup-volume-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let data = root.join("data");
        fs::create_dir_all(&data).unwrap();
        let make = |name: &str| {
            let path = root.join(name);
            fs::create_dir_all(&path).unwrap();
            fs::write(path.join("manifest.json"), b"{}").unwrap();
            path.to_string_lossy().into_owned()
        };
        let backup = make("cv-backup-1");
        remember(
            &data,
            &json!({ "backup": { "folder": backup, "created": "2026-10-01T08:00:00+00:00" } }),
        );
        let recorded = stored(&data);
        // Another stick now answers under the letter of the one that holds the backup.
        let mut elsewhere = recorded.clone();
        elsewhere[0]["volume"] = json!(elsewhere[0]["volume"].as_u64().unwrap_or(0) ^ 1);
        store(&data, &elsewhere);
        fs::remove_dir_all(&backup).unwrap();
        assert_eq!(seen(&data), [(backup.clone(), true, false)]);
        assert_eq!(stored(&data), elsewhere);
        // Its own stick answers and the folder is gone: the administrator deleted it.
        store(&data, &recorded);
        assert!(seen(&data).is_empty());
        assert!(stored(&data).is_empty());

        // An unplugged drive does not answer: kept with present=false, reachable=false.
        let other_root = absent_drive();
        let unplugged = format!("{other_root}Sao lưu\\cv-backup-0");
        let old =
            |folder: &str| json!({ "folder": folder, "created": "2026-09-01T08:00:00+00:00" });
        store(&data, &[old(&unplugged)]);
        assert_eq!(seen(&data), [(unplugged.clone(), false, false)]);
        assert_eq!(stored(&data), [old(&unplugged)]);

        // Entries of a version that did not record the drive, on another drive that answers:
        // one that is not there is kept as present but not reachable, and one that is there
        // gets its drive recorded, so its deletion is noticed later.
        let (kept, away) = (make("cv-backup-2"), root.join("cv-backup-3"));
        let away = away.to_string_lossy().into_owned();
        store(&data, &[old(&kept), old(&away)]);
        assert_eq!(
            seen_with_root(&data, Some(&other_root)),
            [(kept.clone(), true, true), (away.clone(), true, false)]
        );
        assert!(stored(&data)[0]["volume"].as_u64().is_some());
        fs::remove_dir_all(&kept).unwrap();
        assert_eq!(
            seen_with_root(&data, Some(&other_root)),
            [(away.clone(), true, false)]
        );
        assert_eq!(stored(&data), [old(&away)]);

        // Entries without a volume on data's own drive (missing field or null): the data drive
        // cannot be unplugged, so one whose manifest is gone is forgotten, while one that is
        // still there gets its volume recorded.
        let on_data = make("cv-backup-4");
        let missing_null = root.join("cv-backup-5").to_string_lossy().into_owned();
        let gone_null = json!({
            "folder": missing_null,
            "created": "2026-09-01T08:00:00+00:00",
            "volume": null,
        });
        store(&data, &[old(&on_data), old(&away), gone_null]);
        assert_eq!(seen(&data), [(on_data.clone(), true, true)]);
        let after = stored(&data);
        assert_eq!(after.len(), 1);
        assert_eq!(after[0]["folder"], on_data.as_str());
        assert!(after[0]["volume"].as_u64().is_some());
        // ASCII case difference on the drive root still matches data's drive.
        let data_root = volume_root(&data.to_string_lossy()).unwrap();
        let lower_root = data_root.to_ascii_lowercase();
        store(&data, &[old(&away)]);
        assert!(seen_with_root(&data, Some(&lower_root)).is_empty());
        assert!(stored(&data).is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn one_check_of_a_backup_folder_at_a_time_and_its_answer_is_kept() {
        let checks = Inspections::default();
        let answer = checks.run(r"E:\B", || {
            assert_eq!(checks.snapshot().0.as_deref(), Some(r"E:\B"));
            assert_eq!(
                checks.run(r"F:\C", || Ok(json!({}))),
                Err("BACKUP_CHECK_BUSY".to_string())
            );
            Ok(json!({ "backups": [] }))
        });
        assert_eq!(answer, Ok(json!({ "backups": [] })));
        let (running, last) = checks.snapshot();
        assert!(running.is_none());
        assert_eq!(
            last.unwrap(),
            json!({ "folder": r"E:\B", "result": { "backups": [] } })
        );
        assert!(checks
            .run(r"E:\B", || Err("BACKUP_DAMAGED".to_string()))
            .is_err());
        assert_eq!(
            checks.snapshot().1.unwrap(),
            json!({ "folder": r"E:\B", "code": "BACKUP_DAMAGED" })
        );
    }

    #[test]
    fn a_restore_is_requested_only_after_a_yes() {
        let asked = Cell::new(0);
        let requested = Cell::new(0);
        let confirm = |answer: Result<bool, String>| {
            let asked = &asked;
            move || {
                asked.set(asked.get() + 1);
                answer
            }
        };
        let request = || {
            requested.set(requested.get() + 1);
            Ok(json!({ "requested": {} }))
        };
        // Busy: nothing is asked.
        assert_eq!(
            request_restore(true, false, confirm(Ok(true)), request),
            Err("BACKUP_BUSY".to_string())
        );
        assert_eq!(
            request_restore(false, true, confirm(Ok(true)), request),
            Err("MODELS_BUSY".to_string())
        );
        assert_eq!((asked.get(), requested.get()), (0, 0));
        // No, or a box that could not be shown: asked, never requested.
        assert_eq!(
            request_restore(false, false, confirm(Ok(false)), request),
            Err("RESTORE_CANCELLED".to_string())
        );
        assert_eq!(
            request_restore(
                false,
                false,
                confirm(Err("BACKUP_UNAVAILABLE".into())),
                request
            ),
            Err("BACKUP_UNAVAILABLE".to_string())
        );
        assert_eq!((asked.get(), requested.get()), (2, 0));
        // Yes: requested once.
        assert_eq!(
            request_restore(false, false, confirm(Ok(true)), request),
            Ok(json!({ "requested": {} }))
        );
        assert_eq!((asked.get(), requested.get()), (3, 1));
    }

    #[test]
    fn a_share_is_told_by_its_name_and_a_drive_is_not() {
        assert!(super::is_share(r"\\server\share\"));
        assert!(super::is_share(r"\\?\UNC\server\share\"));
        assert!(!super::is_share(r"E:\"));
        assert!(!super::is_share(r"\\?\E:\"));
    }

    #[test]
    fn restore_notices_warn_about_self_changed_and_reset_passwords() {
        for notice in [super::RESTORE_CONFIRM, super::RESTORED] {
            assert!(notice.contains("mật khẩu đã đặt lại"));
            assert!(notice.contains("mật khẩu đã tự đổi"));
            assert!(notice.contains("bị lộ"));
        }
    }
}
