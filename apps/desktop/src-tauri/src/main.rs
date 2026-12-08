#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod models;
mod native;
mod runtime;

use std::sync::{Arc, OnceLock};
use std::time::Duration;

use runtime::{failure_text, Paths, Runtime, Startup};
use tauri::http::header::{HeaderValue, CONTENT_SECURITY_POLICY};
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const TITLE: &str = "Quản lý hồ sơ tuyển dụng";
const APP_WINDOW: &str = "app";
const SPLASH_WINDOW: &str = "splash";
/// The first start creates the database and runs every migration.
const START_WAIT: Duration = Duration::from_secs(600);
/// The page's own origin; no other page may run in the application window.
const PAGE_ORIGIN: &str = "http://tauri.localhost";

#[derive(Default)]
struct Shell {
    runtime: OnceLock<Arc<Runtime>>,
    paths: OnceLock<Paths>,
    models: Arc<models::Models>,
}

impl Shell {
    /// The installed copy's paths, for a request from the application window only.
    fn paths_for(&self, window: &WebviewWindow) -> Result<Paths, String> {
        if window.label() != APP_WINDOW {
            return Err("MODELS_FORBIDDEN".into());
        }
        self.paths
            .get()
            .cloned()
            .ok_or_else(|| "MODELS_UNAVAILABLE".to_string())
    }
}

/// Which model files are installed (`verify` hashes them, which takes a while).
#[tauri::command]
async fn models_status(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
    verify: bool,
) -> Result<serde_json::Value, String> {
    let paths = shell.paths_for(&window)?;
    let mut arguments = vec!["models-status".to_string()];
    if verify {
        arguments.push("--verify".into());
    }
    let mut status = tauri::async_runtime::spawn_blocking(move || models::ask(&paths, &arguments))
        .await
        .map_err(|_| "MODELS_UNAVAILABLE".to_string())??;
    // Read last, so a job that ends after this answer still sends its `models-done`.
    status["busy"] = serde_json::Value::Bool(shell.models.running());
    Ok(status)
}

/// Model packs found at the root of a drive (a USB stick), offered for import.
#[tauri::command]
async fn models_find(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
) -> Result<serde_json::Value, String> {
    let paths = shell.paths_for(&window)?;
    tauri::async_runtime::spawn_blocking(move || models::ask(&paths, &["models-find".to_string()]))
        .await
        .map_err(|_| "MODELS_UNAVAILABLE".to_string())?
}

/// Imports the model files from a folder, in the background.
#[tauri::command]
fn models_import(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
    app: tauri::AppHandle,
    folder: String,
) -> Result<(), String> {
    let paths = shell.paths_for(&window)?;
    let arguments = ["models-import".to_string(), "--from".to_string(), folder];
    shell.models.start(&paths, &arguments, app)
}

/// Downloads the missing model files from the pinned revisions, in the background.
#[tauri::command]
fn models_download(
    window: WebviewWindow,
    shell: tauri::State<'_, Shell>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let paths = shell.paths_for(&window)?;
    shell
        .models
        .start(&paths, &["models-download".to_string()], app)
}

/// Stops the running import or download.
#[tauri::command]
fn models_cancel(window: WebviewWindow, shell: tauri::State<'_, Shell>) -> Result<(), String> {
    shell.paths_for(&window)?;
    shell.models.cancel();
    Ok(())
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
    window.show()?;
    if let Some(splash) = app.get_webview_window(SPLASH_WINDOW) {
        splash.close()?;
    }
    Ok(())
}

fn fail(app: &tauri::AppHandle, paths_logs: &std::path::Path, code: &str) {
    native::error_box(TITLE, &failure_text(code, paths_logs));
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
    // The development configuration declares a window of its own; this mode makes its own.
    if let Some(window) = app.get_webview_window("main") {
        window.destroy()?;
    }
    WebviewWindowBuilder::new(app, SPLASH_WINDOW, WebviewUrl::App("splash.html".into()))
        .title(TITLE)
        .inner_size(460.0, 280.0)
        .resizable(false)
        .center()
        .build()?;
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
    let handle = app.handle().clone();
    std::thread::spawn(move || match outcome.recv_timeout(START_WAIT) {
        Ok(Startup::Ready { client, origin }) => {
            let opened = handle.clone();
            let window_logs = logs.clone();
            let _ = handle.run_on_main_thread(move || {
                if open_application(&opened, &client, &origin).is_err() {
                    fail(&opened, &window_logs, "WINDOW_UNAVAILABLE");
                }
            });
            // Later, an unexpected end of the runtime closes the application with its reason.
            if let Ok(Startup::Failed(code)) = outcome.recv() {
                let ended = handle.clone();
                let _ = handle.run_on_main_thread(move || fail(&ended, &logs, &code));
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
    Ok(())
}

fn main() {
    let app = tauri::Builder::default()
        .manage(Shell::default())
        .invoke_handler(tauri::generate_handler![
            bootstrap_proof,
            models_status,
            models_find,
            models_import,
            models_download,
            models_cancel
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
            let Some(window) = app.get_webview_window("main") else {
                // A release build declares no window of its own: its payload is missing.
                native::error_box(
                    TITLE,
                    &failure_text("PAYLOAD_INCOMPLETE", std::path::Path::new("-")),
                );
                std::process::exit(1);
            };

            // Debug-only inspection fixture uses the required Phase 02 acceptance viewport.
            #[cfg(debug_assertions)]
            if std::env::args().any(|arg| arg == "--inspection-small-window") {
                window.set_size(tauri::LogicalSize::new(1024.0, 768.0))?;
            }

            // Synchronize WebView2 with the actual client area before the first
            // visible frame. Its normal resize handler takes over after startup.
            #[cfg(target_os = "windows")]
            window.as_ref().set_bounds(tauri::Rect {
                position: tauri::PhysicalPosition::new(0, 0).into(),
                size: window.inner_size()?.into(),
            })?;

            window.show()?;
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
    use super::runtime::plain;
    use super::{configuration_script, exact_connect_source};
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
}
