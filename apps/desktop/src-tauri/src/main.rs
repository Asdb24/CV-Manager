#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backups;
mod jobs;
mod links;
mod models;
mod native;
mod runtime;
mod updates;

use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use runtime::{failure_message, failure_text, stopped_text, Paths, Restored, Runtime, Startup};
use tauri::http::header::{HeaderValue, CONTENT_SECURITY_POLICY};
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const TITLE: &str = "Quản lý hồ sơ tuyển dụng";
const APP_WINDOW: &str = "app";
const DEV_WINDOW: &str = "main";
const SPLASH_WINDOW: &str = "splash";
/// The splash while a requested restore runs, before the runtime starts.
const RESTORE_WINDOW: &str = "restore";
/// The splash while the application closes for the installer of an update.
const UPDATE_WINDOW: &str = "update";
/// The first start creates the database and runs every migration.
const START_WAIT: Duration = Duration::from_secs(600);
/// The page's own origin; no other page may run in the application window.
const PAGE_ORIGIN: &str = "http://tauri.localhost";

struct Shell {
    runtime: OnceLock<Arc<Runtime>>,
    paths: OnceLock<Paths>,
    models: Arc<jobs::Job>,
    scan: Arc<jobs::Job>,
    backups: Arc<jobs::Job>,
    inspections: Arc<backups::Inspections>,
    updates: updates::Updates,
}

impl Default for Shell {
    fn default() -> Shell {
        Shell {
            runtime: OnceLock::new(),
            paths: OnceLock::new(),
            models: Arc::new(jobs::Job::new(models::KIND)),
            scan: Arc::new(jobs::Job::new(models::SCAN)),
            backups: Arc::new(jobs::Job::new(backups::KIND)),
            inspections: Arc::default(),
            updates: updates::Updates::default(),
        }
    }
}

impl Shell {
    /// The installed copy's paths, for a request from the application window only. `area`
    /// prefixes the refusal codes (`MODELS_FORBIDDEN`, `BACKUP_UNAVAILABLE`). None once the
    /// installer of an update is about to replace that copy.
    fn paths_for(&self, window: &WebviewWindow, area: &str) -> Result<Paths, String> {
        if window.label() != APP_WINDOW {
            return Err(format!("{area}_FORBIDDEN"));
        }
        if self.updates.installing() {
            return Err(format!("{area}_UNAVAILABLE"));
        }
        self.paths
            .get()
            .cloned()
            .ok_or_else(|| format!("{area}_UNAVAILABLE"))
    }
}

/// Which model files are installed (`verify` hashes them, which takes a while).
#[tauri::command]
async fn models_status(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
    verify: bool,
) -> Result<serde_json::Value, String> {
    let paths = shell.paths_for(&window, "MODELS")?;
    let mut arguments = vec!["models-status".to_string()];
    if verify {
        arguments.push("--verify".into());
    }
    let status = tauri::async_runtime::spawn_blocking(move || models::ask(&paths, &arguments))
        .await
        .map_err(|_| "MODELS_UNAVAILABLE".to_string())??;
    // Read last, so a job that ends after this answer still sends its `models-done`.
    Ok(models::attach_job(status, shell.models.snapshot()))
}

/// Scans the machine's drives for existing model files, in the background.
#[tauri::command]
fn models_scan(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let paths = shell.paths_for(&window, "MODELS")?;
    models::start(&shell.scan, &paths, &["models-scan".to_string()], app)
}

/// Stops the running drive scan.
#[tauri::command]
fn models_scan_cancel(window: WebviewWindow, shell: tauri::State<'_, Shell>) -> Result<(), String> {
    shell.paths_for(&window, "MODELS")?;
    shell.scan.cancel();
    Ok(())
}

/// Imports the model files from a folder, in the background.
#[tauri::command]
fn models_import(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
    app: tauri::AppHandle,
    folder: String,
) -> Result<(), String> {
    let paths = shell.paths_for(&window, "MODELS")?;
    let arguments = models::import_arguments(&folder)?;
    models::start(&shell.models, &paths, &arguments, app)?;
    shell.scan.cancel();
    Ok(())
}

/// Imports individual model files found on the machine, in the background.
#[tauri::command]
fn models_import_files(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
    app: tauri::AppHandle,
    files: BTreeMap<String, String>,
) -> Result<(), String> {
    let paths = shell.paths_for(&window, "MODELS")?;
    let arguments = models::import_files_arguments(&files);
    models::start(&shell.models, &paths, &arguments, app)?;
    shell.scan.cancel();
    Ok(())
}

/// Downloads the missing model files from the pinned revisions, in the background.
#[tauri::command]
fn models_download(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let paths = shell.paths_for(&window, "MODELS")?;
    models::start(&shell.models, &paths, &["models-download".to_string()], app)?;
    shell.scan.cancel();
    Ok(())
}

/// Stops the running import or download.
#[tauri::command]
fn models_cancel(window: WebviewWindow, shell: tauri::State<'_, Shell>) -> Result<(), String> {
    shell.paths_for(&window, "MODELS")?;
    shell.models.cancel();
    Ok(())
}

/// Opens the native Windows folder chooser modal to the application window and returns the
/// chosen path, or None when cancelled. Only the application window may ask.
#[tauri::command]
async fn pick_folder(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
    app: tauri::AppHandle,
    title: String,
) -> Result<Option<String>, String> {
    shell.paths_for(&window, "FOLDER")?;
    let owner = window.hwnd().map_or(0, |handle| handle.0 as isize);
    // Off the async runtime's threads: the dialog waits for the person on the main thread.
    let picked = tauri::async_runtime::spawn_blocking(move || {
        backups::on_main(&app, "FOLDER_UNAVAILABLE", move || {
            native::pick_folder(owner, &title)
        })
    })
    .await
    .map_err(|_| "FOLDER_UNAVAILABLE".to_string())??;
    picked.map_err(|()| "FOLDER_UNAVAILABLE".to_string())
}

/// Only the active application window may invoke window commands: `app` for an installed
/// copy and `main` during development. Splash windows are always refused.
fn is_app_window(label: &str, supervised: bool) -> bool {
    if supervised {
        label == APP_WINDOW
    } else {
        label == DEV_WINDOW
    }
}

/// F11: switches the application window to full screen, or back to how it was before.
/// Returns whether it is full screen now.
#[tauri::command]
async fn toggle_fullscreen(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
) -> Result<bool, String> {
    if !is_app_window(window.label(), shell.paths.get().is_some()) {
        return Err("FULLSCREEN_FORBIDDEN".into());
    }
    let toggled = window
        .is_fullscreen()
        .and_then(|fullscreen| window.set_fullscreen(!fullscreen).map(|()| !fullscreen));
    toggled.map_err(|_| "FULLSCREEN_FAILED".into())
}

/// Shows the hidden application window, with WebView2 already at the size of the client area so
/// the first visible frame has no gap. WebView2's own resize handler takes over afterwards.
fn present(window: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "windows")]
    window.as_ref().set_bounds(tauri::Rect {
        position: tauri::PhysicalPosition::new(0, 0).into(),
        size: window.inner_size()?.into(),
    })?;
    window.show()
}

/// The one-time authority for the first-run screen. Only the application window may ask,
/// and only an installed copy without an administrator gets one.
#[tauri::command]
async fn bootstrap_proof(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
) -> Result<String, String> {
    if window.label() != APP_WINDOW {
        return Err("BOOTSTRAP_PROOF_FORBIDDEN".into());
    }
    let runtime = Arc::clone(
        shell
            .runtime
            .get()
            .ok_or_else(|| "BOOTSTRAP_PROOF_UNAVAILABLE".to_string())?,
    );
    // Waiting for `run` must not hold the window's event loop.
    tauri::async_runtime::spawn_blocking(move || runtime.proof())
        .await
        .map_err(|_| "BOOTSTRAP_PROOF_UNAVAILABLE".to_string())?
}

/// The page learns its API origin only now, so it is injected before any page script runs,
/// and only into this application's own top-level page.
fn configuration_script(client: &str) -> String {
    format!(
        "if (window.location.origin === {origin:?} && window.top === window) {{ \
         globalThis.__CV_CLIENT_CONFIGURATION__ = Object.freeze({client}); }}",
        origin = PAGE_ORIGIN,
    )
}

/// The page may reach exactly the API it was started with, besides itself and the IPC.
fn exact_connect_source(policy: &str, origin: &str) -> String {
    let allowed = format!("connect-src 'self' ipc: http://ipc.localhost {origin}");
    let mut directives: Vec<String> = policy
        .split(';')
        .map(str::trim)
        .filter(|directive| !directive.is_empty() && !directive.starts_with("connect-src"))
        .map(str::to_string)
        .collect();
    directives.push(allowed);
    directives.join("; ")
}

fn open_application(app: &tauri::AppHandle, client: &str, origin: &str) -> tauri::Result<()> {
    let origin = origin.to_string();
    let window = WebviewWindowBuilder::new(app, APP_WINDOW, WebviewUrl::App("index.html".into()))
        .title(TITLE)
        .inner_size(1280.0, 800.0)
        .min_inner_size(640.0, 480.0)
        .center()
        .visible(false)
        .initialization_script(configuration_script(client))
        // Exactly the page's own origin: a prefix test would also admit other hosts.
        .on_navigation(|url| {
            url.scheme() == "http"
                && url.host_str() == Some("tauri.localhost")
                && url.port().is_none()
        })
        .on_web_resource_request(move |_request, response| {
            let headers = response.headers_mut();
            let current = headers
                .get(CONTENT_SECURITY_POLICY)
                .and_then(|value| value.to_str().ok())
                .unwrap_or("default-src 'self'")
                .to_string();
            if let Ok(value) = HeaderValue::from_str(&exact_connect_source(&current, &origin)) {
                headers.insert(CONTENT_SECURITY_POLICY, value);
            }
        })
        .build()?;
    window.maximize()?;
    present(&window)?;
    if let Some(splash) = app.get_webview_window(SPLASH_WINDOW) {
        splash.close()?;
    }
    Ok(())
}

fn fail(app: &tauri::AppHandle, paths_logs: &std::path::Path, code: &str) {
    native::error_box(TITLE, &failure_text(code, paths_logs));
    app.exit(1);
}

fn fail_stopped(app: &tauri::AppHandle, paths_logs: &std::path::Path, code: &str) {
    native::error_box(TITLE, &stopped_text(code, paths_logs));
    app.exit(1);
}

/// An installed copy: start the runtime, show the splash, then the application.
fn supervise(app: &tauri::App, paths: Paths) -> Result<(), Box<dyn std::error::Error>> {
    match native::single_instance("Local\\org.coursework.agencycv", TITLE) {
        native::Instance::Alone => {}
        native::Instance::Shown => std::process::exit(0),
        native::Instance::StillClosing => {
            native::error_box(TITLE, &failure_text("STILL_CLOSING", &paths.logs()));
            std::process::exit(1);
        }
    }
    // Without WebView2 no window of this application can open, so the reason can only be
    // shown natively.
    if !native::webview2_installed() {
        native::error_box(TITLE, &failure_text("WEBVIEW2_MISSING", &paths.logs()));
        std::process::exit(1);
    }
    if !native::kill_children_with_me() {
        native::error_box(
            TITLE,
            &failure_text("JOB_OBJECT_UNAVAILABLE", &paths.logs()),
        );
        std::process::exit(1);
    }
    app.state::<Shell>().updates.enable(app.handle());
    // The development configuration declares a window of its own; this mode makes its own.
    if let Some(window) = app.get_webview_window(DEV_WINDOW) {
        window.destroy()?;
    }
    if backups::restore_requested(&paths) {
        // A restore asked for in Settings runs now, before the runtime, on a worker thread:
        // this hook runs on the main thread, and the splash must paint while it works.
        // Closing this window ends the shell, and its job ends the restore; the next start
        // finishes or undoes it by its recorded phase.
        open_splash(app.handle(), RESTORE_WINDOW, "splash-restore.html")?;
        let handle = app.handle().clone();
        std::thread::spawn(move || {
            let outcome = backups::run_pending(&paths);
            let main = handle.clone();
            let _ = handle.run_on_main_thread(move || after_restore(&main, paths, &outcome));
        });
        return Ok(());
    }
    open_splash(app.handle(), SPLASH_WINDOW, "splash.html")?;
    start_runtime(app.handle(), paths);
    Ok(())
}

fn open_splash(app: &tauri::AppHandle, label: &str, page: &str) -> tauri::Result<()> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .title(TITLE)
        .inner_size(460.0, 280.0)
        .resizable(false)
        .center()
        .build()?;
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
enum RestoreNotice {
    Info(&'static str),
    Error(String),
}

#[derive(Debug, PartialEq, Eq)]
enum AfterRestore {
    Start(Option<RestoreNotice>),
    Exit(String),
}

/// Decides what `after_restore` shows and whether the application opens or closes. When the
/// request file is still on disk after a failure, the application closes so the user cannot
/// work on data that the next open would overwrite.
fn plan_after_restore(
    outcome: &Result<serde_json::Value, String>,
    still_requested: bool,
    logs: &std::path::Path,
) -> AfterRestore {
    match outcome {
        // Nothing was asked after all (the request went before this open read it).
        Ok(result) if result["restored"].is_null() => AfterRestore::Start(None),
        Ok(_) => AfterRestore::Start(Some(RestoreNotice::Info(backups::restored_text()))),
        Err(code) => {
            let text = restore_failure_text(code, still_requested, logs);
            if still_requested {
                AfterRestore::Exit(text)
            } else {
                AfterRestore::Start(Some(RestoreNotice::Error(text)))
            }
        }
    }
}

/// After the restore of this open: if the request is still on disk after a failure, tell the
/// person it was kept and close; otherwise open the ordinary splash, say what happened, then
/// start the runtime on the restored data or on the data that was kept. The box is closed
/// before the runtime starts, which may have an end of an interrupted restore of its own to
/// tell.
fn after_restore(
    app: &tauri::AppHandle,
    paths: Paths,
    outcome: &Result<serde_json::Value, String>,
) {
    let logs = paths.logs();
    let still_requested = outcome.is_err() && backups::restore_requested(&paths);
    match plan_after_restore(outcome, still_requested, &logs) {
        AfterRestore::Exit(error) => {
            if let Some(window) = app.get_webview_window(RESTORE_WINDOW) {
                let _ = window.hide();
            }
            native::error_box(TITLE, &error);
            app.exit(1);
        }
        AfterRestore::Start(notice) => {
            // The new splash first: with no window left the application would end.
            if open_splash(app, SPLASH_WINDOW, "splash.html").is_err() {
                fail(app, &logs, "WINDOW_UNAVAILABLE");
                return;
            }
            if let Some(window) = app.get_webview_window(RESTORE_WINDOW) {
                let _ = window.close();
            }
            match notice {
                None => {}
                Some(RestoreNotice::Info(text)) => native::info_box(0, TITLE, text),
                Some(RestoreNotice::Error(text)) => native::error_box(TITLE, &text),
            }
            start_runtime(app, paths);
        }
    }
}

/// A restore at this open that did not complete: what state it left, then why when the code
/// says so. When the request is still on disk the application closes instead of opening on the
/// current data; otherwise it still opens, so nothing here may say that it could not start.
fn restore_failure_text(code: &str, kept: bool, logs: &std::path::Path) -> String {
    failure_message(backups::restore_failure_lead(code, kept), code, logs)
}

/// Notice shown once the application window opens, when `prepare` completed or undid an
/// interrupted restore.
fn startup_restore_notice(restore: Restored) -> &'static str {
    match restore {
        Restored::Completed => backups::restored_text(),
        Restored::RolledBack => backups::restore_rolled_back_text(),
    }
}

/// Starts the runtime, then shows the application when it is ready.
fn start_runtime(app: &tauri::AppHandle, paths: Paths) {
    let logs = paths.logs();
    let (runtime, outcome) = match Runtime::start(&paths) {
        Ok(started) => started,
        Err(code) => {
            native::error_box(TITLE, &failure_text(&code, &logs));
            std::process::exit(1);
        }
    };
    let shell = app.state::<Shell>();
    let _ = shell.runtime.set(Arc::clone(&runtime));
    let _ = shell.paths.set(paths.clone());
    let handle = app.clone();
    std::thread::spawn(move || match outcome.recv_timeout(START_WAIT) {
        Ok(Startup::Ready {
            client,
            origin,
            restore,
        }) => {
            let opened = handle.clone();
            let window_logs = logs.clone();
            let notice = restore.map(startup_restore_notice);
            let _ = handle.run_on_main_thread(move || {
                if open_application(&opened, &client, &origin).is_err() {
                    fail(&opened, &window_logs, "WINDOW_UNAVAILABLE");
                    return;
                }
                if let Some(text) = notice {
                    let owner = opened
                        .get_webview_window(APP_WINDOW)
                        .and_then(|window| window.hwnd().ok())
                        .map_or(0, |hwnd| hwnd.0 as isize);
                    native::info_box(owner, TITLE, text);
                }
            });
            // Later, an unexpected end of the runtime closes the application with its reason.
            if let Ok(Startup::Failed(code)) = outcome.recv() {
                let ended = handle.clone();
                let _ = handle.run_on_main_thread(move || fail_stopped(&ended, &logs, &code));
            }
        }
        Ok(Startup::Failed(code)) => {
            let ended = handle.clone();
            let _ = handle.run_on_main_thread(move || fail(&ended, &logs, &code));
        }
        Err(_) => {
            let ended = handle.clone();
            let _ = handle.run_on_main_thread(move || fail(&ended, &logs, "START_TIMEOUT"));
        }
    });
}

fn main() {
    let app = tauri::Builder::default()
        .manage(Shell::default())
        .invoke_handler(tauri::generate_handler![
            bootstrap_proof,
            pick_folder,
            toggle_fullscreen,
            links::open_link,
            models_status,
            models_scan,
            models_scan_cancel,
            models_import,
            models_import_files,
            models_download,
            models_cancel,
            backups::backup_status,
            backups::backup_inspect,
            backups::backup_create,
            backups::backup_cancel,
            backups::backup_restore,
            updates::update_status,
            updates::update_automatic,
            updates::update_check,
            updates::update_download,
            updates::update_cancel,
            updates::update_install
        ])
        .setup(|app| {
            let paths = Paths::find(
                app.path().resource_dir().ok(),
                app.path().app_local_data_dir().ok(),
            );
            if let Some(paths) = paths {
                return supervise(app, paths);
            }
            // Development: the API runs on its own (scripts/dev_stack.py).
            let Some(window) = app.get_webview_window(DEV_WINDOW) else {
                // A release build declares no window of its own: its payload is missing.
                native::error_box(
                    TITLE,
                    &failure_text("PAYLOAD_INCOMPLETE", std::path::Path::new("-")),
                );
                std::process::exit(1);
            };

            // Debug-only inspection fixture uses the required Phase 02 acceptance viewport.
            if cfg!(debug_assertions)
                && std::env::args().any(|arg| arg == "--inspection-small-window")
            {
                window.set_size(tauri::LogicalSize::new(1024.0, 768.0))?;
            } else {
                window.maximize()?;
            }
            present(&window)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("SHELL_START_FAILED");
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            // API first, then the database, before the process (and its job) ends.
            if let Some(runtime) = handle.state::<Shell>().runtime.get() {
                runtime.stop();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::backups;
    use super::runtime::{plain, Restored};
    use super::{
        configuration_script, exact_connect_source, is_app_window, plan_after_restore,
        restore_failure_text, startup_restore_notice, AfterRestore, RestoreNotice,
    };
    use std::path::PathBuf;

    #[test]
    fn resource_paths_lose_the_verbatim_prefix() {
        let installed = PathBuf::from(r"\\?\C:\Users\Người dùng\AppData\Local\CV Manager");
        assert_eq!(
            plain(installed),
            PathBuf::from(r"C:\Users\Người dùng\AppData\Local\CV Manager")
        );
        let unc = PathBuf::from(r"\\?\UNC\server\share\app");
        assert_eq!(plain(unc.clone()), unc);
        let ordinary = PathBuf::from(r"D:\data");
        assert_eq!(plain(ordinary.clone()), ordinary);
    }

    #[test]
    fn a_failed_restore_at_open_says_what_state_it_left() {
        let logs = std::path::Path::new("logs");
        let lead = |code: &str, kept: bool| {
            restore_failure_text(code, kept, logs)
                .split("\n\n")
                .next()
                .unwrap_or_default()
                .to_string()
        };
        // The data was replaced: never "not restored", never "opens on the current data".
        let unfinished = restore_failure_text("RESTORE_UNFINISHED", false, logs);
        assert!(lead("RESTORE_UNFINISHED", false).starts_with("Dữ liệu đã được thay"));
        assert!(!unfinished.contains("Chưa khôi phục được"));
        assert!(!unfinished.contains("mở tiếp"));
        assert!(unfinished.contains("Mã lỗi: RESTORE_UNFINISHED"));
        // Stopped half-way: the start undoes it; nothing says it opens as it was.
        let rollback = restore_failure_text("RESTORE_ROLLBACK_FAILED", false, logs);
        assert!(lead("RESTORE_ROLLBACK_FAILED", false).contains("dữ liệu cũ về"));
        assert!(!rollback.contains("mở tiếp"));
        // A code without its own sentence: the state it left, never a failed start.
        let other = restore_failure_text("INTERNAL_ERROR", false, logs);
        assert!(other.contains("Ứng dụng sẽ mở tiếp"));
        assert!(!other.contains("Không khởi động được"));
        assert!(other.contains("Mã lỗi: INTERNAL_ERROR"));
        // Not run (request still on disk): the request waits for the next open.
        for code in [
            "ALREADY_RUNNING",
            "API_ALREADY_RUNNING",
            "BACKUP_BUSY",
            "BACKUP_IN_PROGRESS",
            "RUNTIME_START_FAILED",
            "DATA_DIRECTORY_UNAVAILABLE",
            "INTERNAL_ERROR",
        ] {
            let sentence = lead(code, true);
            assert!(sentence.contains("được giữ lại"), "{code}");
            assert!(!sentence.contains("mở tiếp"), "{code}");
        }
        // Refused before the swap, or undone (request gone): the current data stays.
        for code in [
            "RESTORE_FAILED",
            "BACKUP_NOT_FOUND",
            "BACKUP_DAMAGED",
            "RESTORE_NO_ROOM",
            "RESTORE_COPY_FAILED",
            "RESTORE_DOCUMENTS_INCOMPLETE",
            "BACKUP_FROM_OTHER_INSTALLATION",
        ] {
            assert_eq!(
                lead(code, false),
                "Chưa khôi phục được từ bản sao lưu. Ứng dụng sẽ mở tiếp với dữ liệu hiện tại.",
                "{code}"
            );
        }
    }

    #[test]
    fn after_restore_closes_while_request_remains_and_starts_once_gone() {
        let logs = std::path::Path::new("logs");
        for code in [
            "BACKUP_BUSY",
            "ALREADY_RUNNING",
            "RUNTIME_START_FAILED",
            "DATA_DIRECTORY_UNAVAILABLE",
            "INTERNAL_ERROR",
        ] {
            let outcome = Err(code.to_string());
            let AfterRestore::Exit(text) = plan_after_restore(&outcome, true, logs) else {
                panic!("{code} with kept request must exit");
            };
            assert!(text.contains("được giữ lại"), "{code}");
            assert!(!text.contains("mở tiếp"), "{code}");
            assert!(text.contains(&format!("Mã lỗi: {code}")), "{code}");
        }
        for code in ["RESTORE_UNFINISHED", "RESTORE_ROLLBACK_FAILED"] {
            let outcome = Err(code.to_string());
            let AfterRestore::Exit(text) = plan_after_restore(&outcome, true, logs) else {
                panic!("{code} with kept request must exit");
            };
            assert!(!text.contains("mở tiếp"), "{code}");
            assert!(!text.contains("Chưa chạy khôi phục"), "{code}");
        }
        let gone = plan_after_restore(&Err("BACKUP_NOT_FOUND".to_string()), false, logs);
        let AfterRestore::Start(Some(RestoreNotice::Error(text))) = gone else {
            panic!("consumed request must still start");
        };
        assert!(text.contains("Ứng dụng sẽ mở tiếp"));
        let none = Ok(serde_json::json!({ "restored": null }));
        assert_eq!(
            plan_after_restore(&none, false, logs),
            AfterRestore::Start(None)
        );
        let restored = Ok(serde_json::json!({ "restored": { "documents": 1 } }));
        assert_eq!(
            plan_after_restore(&restored, false, logs),
            AfterRestore::Start(Some(RestoreNotice::Info(backups::restored_text())))
        );
    }

    #[test]
    fn connect_source_is_the_one_api_origin() {
        let policy = "default-src 'self'; script-src 'self'; connect-src 'self' http://127.0.0.1:*";
        let result = exact_connect_source(policy, "http://127.0.0.1:41384");
        assert!(result.contains("script-src 'self'"));
        assert!(
            result.ends_with("connect-src 'self' ipc: http://ipc.localhost http://127.0.0.1:41384")
        );
        assert!(!result.contains("127.0.0.1:*"));
        assert_eq!(result.matches("connect-src").count(), 1);
        // A policy without connect-src gets one.
        assert!(
            exact_connect_source("default-src 'self'", "http://127.0.0.1:1")
                .contains("connect-src 'self' ipc: http://ipc.localhost http://127.0.0.1:1")
        );
    }

    #[test]
    fn configuration_goes_only_to_the_application_page() {
        let script = configuration_script("{\"api_origin\":\"http://127.0.0.1:2\"}");
        assert!(script.starts_with(
            "if (window.location.origin === \"http://tauri.localhost\" && window.top === window)"
        ));
        assert!(script.contains("Object.freeze({\"api_origin\":\"http://127.0.0.1:2\"})"));
    }

    #[test]
    fn startup_restore_notice_says_how_an_interrupted_restore_ended() {
        assert_eq!(
            startup_restore_notice(Restored::Completed),
            backups::restored_text()
        );
        let rolled_back = startup_restore_notice(Restored::RolledBack);
        assert!(rolled_back.contains("đưa dữ liệu cũ về"));
        assert!(rolled_back.contains("chưa khôi phục"));
    }

    #[test]
    fn only_the_active_application_window_may_toggle_fullscreen() {
        assert!(is_app_window("app", true));
        for forbidden in ["main", "splash", "restore", "update", ""] {
            assert!(!is_app_window(forbidden, true), "supervised: {forbidden}");
        }
        assert!(is_app_window("main", false));
        for forbidden in ["app", "splash", "restore", "update", ""] {
            assert!(!is_app_window(forbidden, false), "dev: {forbidden}");
        }
    }
}
