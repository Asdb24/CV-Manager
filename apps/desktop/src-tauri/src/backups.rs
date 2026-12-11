//! Backup and restore from the Settings panel (admin only, an installed copy).
//!
//! All the work is `python -m cv_api.standalone backup | backup-inspect | restore` (apps/api/
//! src/cv_api/standalone/backup.py and restore.py, under test there). A backup runs in the
//! background (jobs.rs) and reports `backup-progress` {stage, done, total} and `backup-done`
//! {ok, code, result}. A restore is only requested here (`restore --request`, quick checks);
//! the application then closes, and the next open runs `restore --pending` before the runtime
//! starts (main.rs). The application never deletes a backup: it only remembers the folders it
//! made, so that Settings can remind the administrator to delete old ones.

use std::fs;
use std::path::Path;
use std::sync::mpsc::channel;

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
/// The backup folders this application made, for the reminder to delete old ones.
const HISTORY: &str = "backup-history.json";
/// More than anyone keeps; the oldest are forgotten first.
const HISTORY_LIMIT: usize = 500;

const RESTORE_CONFIRM: &str = "Khôi phục dữ liệu từ bản sao lưu này?\n\n{folder}\n\n\
Toàn bộ dữ liệu hiện tại (hồ sơ, CV, tài khoản, phiên đăng nhập) sẽ bị thay bằng dữ liệu lúc \
sao lưu. Mọi việc làm sau thời điểm đó sẽ mất, kể cả tài khoản mới, mật khẩu đã đổi hay tài \
khoản đã khóa; hãy làm lại sau khi khôi phục. Những lần xóa ứng viên, rút đồng ý và thu hồi \
chính sách sau thời điểm đó thì không mất: ứng dụng làm lại chúng.\n\n\
Ứng dụng sẽ đóng ngay. Lần mở sau, ứng dụng khôi phục rồi mọi người đăng nhập lại. Ứng dụng \
không có nút hoàn tác việc này.";
const RESTORE_CLOSING: &str = "Đã ghi yêu cầu khôi phục. Ứng dụng sẽ đóng bây giờ.\n\n\
Hãy mở lại ứng dụng để khôi phục. Việc này có thể mất vài phút; đừng tắt máy trong lúc đó.";
const RESTORED: &str = "Đã khôi phục dữ liệu như lúc sao lưu. Mọi người cần đăng nhập lại.\n\n\
Những thay đổi tài khoản sau thời điểm sao lưu (tài khoản mới, mật khẩu đã đổi, tài khoản đã \
khóa) cần làm lại.";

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

fn still_there(item: &Value) -> bool {
    item["folder"]
        .as_str()
        .is_some_and(|folder| Path::new(folder).join("manifest.json").is_file())
}

/// Adds the backup a `backup` result line names to the history. Folders deleted since are
/// forgotten; the write goes through a `.new` file and a rename.
pub fn remember(data: &Path, result: &Value) {
    let (Some(folder), Some(created)) = (
        result["backup"]["folder"].as_str(),
        result["backup"]["created"].as_str(),
    ) else {
        return;
    };
    let mut items: Vec<Value> = read_history(data)
        .into_iter()
        .filter(|item| item["folder"] != folder && still_there(item))
        .collect();
    items.push(json!({ "folder": folder, "created": created }));
    let skip = items.len().saturating_sub(HISTORY_LIMIT);
    let items: Vec<Value> = items.into_iter().skip(skip).collect();
    let target = data.join(HISTORY);
    let pending = data.join(format!("{HISTORY}.new"));
    if let Ok(bytes) = serde_json::to_vec_pretty(&json!({ "backups": items })) {
        if fs::write(&pending, bytes).is_ok() {
            let _ = fs::rename(&pending, &target);
        }
    }
}

/// The backups this application made that are still where it put them.
pub fn known(data: &Path) -> Vec<Value> {
    read_history(data).into_iter().filter(still_there).collect()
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

/// What the person is told after the restore that ran at this open.
pub fn restored_text() -> &'static str {
    RESTORED
}

/// Runs `action` on the main thread (where the shell's message boxes belong) and waits.
fn on_main<T: Send + 'static>(
    app: &AppHandle,
    action: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    let (sender, receiver) = channel();
    app.run_on_main_thread(move || {
        let _ = sender.send(action());
    })
    .map_err(|_| "BACKUP_UNAVAILABLE".to_string())?;
    receiver
        .recv()
        .map_err(|_| "BACKUP_UNAVAILABLE".to_string())
}

/// Whether a backup runs, and the backups made here (for the reminder to delete old ones).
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
    // Read last, so a backup that ends after this answer still sends its `backup-done`.
    Ok(json!({ "backups": backups, "busy": shell.backups.running() }))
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
    let folder = checked_folder(&folder, "BACKUP_NOT_FOUND")?;
    tauri::async_runtime::spawn_blocking(move || {
        jobs::ask(
            jobs::command(&paths, &inspect_arguments(&folder, verify)),
            "BACKUP_UNAVAILABLE",
            "BACKUP_FAILED",
        )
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
    let folder = checked_folder(&folder, "BACKUP_NOT_FOUND")?;
    // Closing the application would stop either of them half-way.
    if shell.backups.running() {
        return Err("BACKUP_BUSY".into());
    }
    if shell.models.running() {
        return Err("MODELS_BUSY".into());
    }
    let owner = window.hwnd().map(|handle| handle.0 as isize).unwrap_or(0);
    let text = RESTORE_CONFIRM.replace("{folder}", &folder);
    let asking = app.clone();
    // The answer is waited for off the async runtime's threads.
    let confirmed = tauri::async_runtime::spawn_blocking(move || {
        on_main(&asking, move || native::confirm_box(owner, TITLE, &text))
    })
    .await
    .map_err(|_| "BACKUP_UNAVAILABLE".to_string())??;
    if !confirmed {
        return Err("RESTORE_CANCELLED".into());
    }
    let answer = tauri::async_runtime::spawn_blocking(move || {
        jobs::ask(
            jobs::command(&paths, &request_arguments(&folder)),
            "BACKUP_UNAVAILABLE",
            "BACKUP_FAILED",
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
        backup_arguments, checked_folder, inspect_arguments, known, remember, request_arguments,
        HISTORY,
    };
    use serde_json::json;
    use std::fs;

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
    fn the_history_keeps_the_backups_that_are_still_there() {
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
        let (first, second) = (folder("cv-backup-1"), folder("cv-backup-2"));
        assert!(known(&data).is_empty());
        let result = |folder: &str, created: &str| json!({ "backup": { "folder": folder, "created": created, "documents": 1 } });
        remember(&data, &result(&first, "2026-10-01T08:00:00+00:00"));
        remember(&data, &result(&second, "2026-12-01T08:00:00+00:00"));
        // The same folder twice is one entry; a result without a folder changes nothing.
        remember(&data, &result(&second, "2026-12-01T08:00:00+00:00"));
        remember(&data, &json!({ "backup": null }));
        let listed = known(&data);
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0]["folder"], first.as_str());
        assert_eq!(listed[0]["created"], "2026-10-01T08:00:00+00:00");
        // A folder the administrator deleted is no longer listed, and is forgotten at the next
        // write.
        fs::remove_dir_all(&first).unwrap();
        assert_eq!(known(&data).len(), 1);
        let third = folder("cv-backup-3");
        remember(&data, &result(&third, "2026-12-10T08:00:00+00:00"));
        let text = fs::read_to_string(data.join(HISTORY)).unwrap();
        assert!(!text.contains("cv-backup-1"));
        assert_eq!(known(&data).len(), 2);
        // A damaged history is read as empty, not as an error.
        fs::write(data.join(HISTORY), b"{not json").unwrap();
        assert!(known(&data).is_empty());
        let _ = fs::remove_dir_all(&root);
    }
}
