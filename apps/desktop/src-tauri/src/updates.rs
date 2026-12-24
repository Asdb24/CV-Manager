//! In-app update of an installed copy, from the GitHub releases.
//!
//! The page asks (`update_check`, at most once by itself after sign-in, unless Settings turned
//! that off); a person decides to download, and then to install. The package must be signed
//! with the key whose public half is in tauri.release.conf.json, for exactly the version
//! announced. Installing closes the application in order, runs the installer over it and opens
//! the new version, whose first start migrates the data (cv_api.standalone.upgrade).
//!
//! Nothing about this computer or its data is sent: the requests are plain downloads. Every
//! change of state goes to the window as `update-state`, the answer of `update_status`.

use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

use crate::{native, Shell, TITLE};

const STATE_EVENT: &str = "update-state";
/// Whether to look for a new version after sign-in; only written once Settings changes it.
const PREFERENCE: &str = "updates.json";
const CHECK_WAIT: Duration = Duration::from_secs(20);
/// A download may take long, but not stand still for longer than this.
const STALL_WAIT: Duration = Duration::from_secs(60);
const INSTALL_FAILED: &str = "Chưa cài được bản cập nhật vì không chạy được bộ cài. Phiên bản \
đang dùng và dữ liệu còn nguyên. Hãy mở lại ứng dụng rồi thử lại.";

/// How far the update is. `T` is the updater's own record of it.
enum Phase<T> {
    None,
    Offered(T),
    Downloading {
        item: T,
        done: u64,
        total: Option<u64>,
    },
    Ready {
        item: T,
        package: Vec<u8>,
    },
    Installing,
}

struct Machine<T> {
    phase: Phase<T>,
    /// The version `phase` is about.
    version: Option<String>,
    /// Why the last download or installation came to nothing.
    code: Option<&'static str>,
    /// The number of the last download: one that was stopped must not report later.
    run: u64,
}

impl<T: Clone> Machine<T> {
    const fn new() -> Machine<T> {
        Machine {
            phase: Phase::None,
            version: None,
            code: None,
            run: 0,
        }
    }

    /// What a check found. A download that started meanwhile, or a finished one, stays.
    fn found(&mut self, update: Option<(String, T)>) {
        if !matches!(self.phase, Phase::None | Phase::Offered(_)) {
            return;
        }
        self.code = None;
        (self.version, self.phase) = match update {
            Some((version, item)) => (Some(version), Phase::Offered(item)),
            None => (None, Phase::None),
        };
    }

    fn download(&mut self) -> Result<(u64, T), &'static str> {
        let Phase::Offered(item) = &self.phase else {
            return Err("UPDATE_BUSY");
        };
        let item = item.clone();
        self.run += 1;
        self.code = None;
        self.phase = Phase::Downloading {
            item: item.clone(),
            done: 0,
            total: None,
        };
        Ok((self.run, item))
    }

    /// Counts a received piece; true when the window should hear of it (a new percent).
    fn received(&mut self, run: u64, bytes: usize, size: Option<u64>) -> bool {
        let Phase::Downloading { done, total, .. } = &mut self.phase else {
            return false;
        };
        if run != self.run {
            return false;
        }
        let percent = |done: u64| size.map(|size| done * 100 / size.max(1));
        let before = percent(*done);
        *done += bytes as u64;
        *total = size;
        percent(*done) != before
    }

    /// The end of download `run`: its package, or why there is none.
    fn finished(&mut self, run: u64, end: Result<Vec<u8>, &'static str>) {
        let Phase::Downloading { item, .. } = &self.phase else {
            return;
        };
        if run != self.run {
            return;
        }
        let item = item.clone();
        self.phase = match end {
            Ok(package) => Phase::Ready { item, package },
            Err(code) => {
                self.code = Some(code);
                Phase::Offered(item)
            }
        };
    }

    fn install(&mut self) -> Result<(T, Vec<u8>), &'static str> {
        match std::mem::replace(&mut self.phase, Phase::Installing) {
            Phase::Ready { item, package } => Ok((item, package)),
            other => {
                self.phase = other;
                Err("UPDATE_NOT_READY")
            }
        }
    }

    /// An installation that did not begin: the package can be installed later.
    fn not_installed(&mut self, item: T, package: Vec<u8>, code: Option<&'static str>) {
        self.phase = Phase::Ready { item, package };
        self.code = code;
    }

    fn status(&self) -> Value {
        let (phase, done, total) = match &self.phase {
            Phase::None => ("none", None, None),
            Phase::Offered(_) => ("offered", None, None),
            Phase::Downloading { done, total, .. } => ("downloading", Some(*done), *total),
            Phase::Ready { .. } => ("ready", None, None),
            Phase::Installing => ("installing", None, None),
        };
        json!({
            "phase": phase,
            "version": self.version,
            "done": done,
            "total": total,
            "code": self.code,
        })
    }
}

pub struct Updates {
    /// Set when this build knows where to look and whose signature to trust.
    enabled: OnceLock<()>,
    machine: Mutex<Machine<Update>>,
    download: Mutex<Option<JoinHandle<()>>>,
    /// Set once the runtime was stopped for the installer: this process cannot go on.
    closed: AtomicBool,
}

impl Default for Updates {
    fn default() -> Updates {
        Updates {
            enabled: OnceLock::new(),
            machine: Mutex::new(Machine::new()),
            download: Mutex::new(None),
            closed: AtomicBool::new(false),
        }
    }
}

impl Updates {
    /// Only an installed copy can be replaced by an installer, so only `supervise` calls this.
    /// The plugin's own commands stay closed to every window (capabilities/app.json). A build
    /// without the release configuration has no `plugins.updater`: it runs, without updates.
    pub fn enable(&self, app: &AppHandle) {
        if app
            .plugin(tauri_plugin_updater::Builder::new().build())
            .is_ok()
        {
            let _ = self.enabled.set(());
        }
    }

    fn with<R>(&self, act: impl FnOnce(&mut Machine<Update>) -> R) -> Result<R, String> {
        self.machine
            .lock()
            .map(|mut machine| act(&mut machine))
            .map_err(|_| "UPDATE_UNAVAILABLE".to_string())
    }

    /// From the installation's start on, the window may not ask the shell for anything new.
    pub fn installing(&self) -> bool {
        self.with(|machine| matches!(machine.phase, Phase::Installing)) != Ok(false)
    }

    fn tell(&self, app: &AppHandle) {
        if let Ok(status) = self.with(|machine| machine.status()) {
            let _ = app.emit(STATE_EVENT, status);
        }
    }
}

fn automatic(data: &Path) -> bool {
    fs::read(data.join(PREFERENCE))
        .ok()
        .and_then(|text| serde_json::from_slice::<Value>(&text).ok())
        .and_then(|value| value["automatic"].as_bool())
        .unwrap_or(true)
}

fn set_automatic(data: &Path, automatic: bool) -> Result<(), String> {
    fs::write(
        data.join(PREFERENCE),
        json!({ "automatic": automatic }).to_string(),
    )
    .map_err(|_| "UPDATE_PREFERENCE_NOT_SAVED".to_string())
}

fn download_code(error: &Error) -> &'static str {
    match error {
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::MissingSignedVersion
        | Error::SignedVersionMismatch { .. } => "UPDATE_SIGNATURE_INVALID",
        _ => "UPDATE_DOWNLOAD_FAILED",
    }
}

/// The state of the update, this version, and whether to check after sign-in.
#[tauri::command]
pub fn update_status(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    app: AppHandle,
) -> Result<Value, String> {
    let paths = shell.paths_for(&window, "UPDATE")?;
    Ok(json!({
        "current": app.package_info().version.to_string(),
        "automatic": automatic(&paths.data),
        "update": shell.updates.with(|machine| machine.status())?,
    }))
}

#[tauri::command]
pub fn update_automatic(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    automatic: bool,
) -> Result<(), String> {
    set_automatic(&shell.paths_for(&window, "UPDATE")?.data, automatic)
}

/// Asks the release page for a newer version.
#[tauri::command]
pub async fn update_check(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    app: AppHandle,
) -> Result<(), String> {
    shell.paths_for(&window, "UPDATE")?;
    if shell.updates.enabled.get().is_none() {
        return Err("UPDATE_UNAVAILABLE".into());
    }
    let closing = app.clone();
    let updater = app
        .updater_builder()
        .timeout(CHECK_WAIT)
        .configure_client(|client| client.connect_timeout(CHECK_WAIT).read_timeout(STALL_WAIT))
        .on_before_exit(move || close_for_installer(&closing))
        .build()
        .map_err(|_| "UPDATE_UNAVAILABLE".to_string())?;
    let mut update = updater
        .check()
        .await
        .map_err(|_| "UPDATE_CHECK_FAILED".to_string())?;
    if let Some(update) = &mut update {
        // The time a whole request may take is for the question only: the installer comes as
        // slowly as the connection is, and a download that stalls ends by STALL_WAIT.
        update.timeout = None;
    }
    shell
        .updates
        .with(|machine| machine.found(update.map(|update| (update.version.clone(), update))))?;
    shell.updates.tell(&app);
    Ok(())
}

/// Downloads the offered version in the background and checks its signature.
#[tauri::command]
pub fn update_download(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    app: AppHandle,
) -> Result<(), String> {
    shell.paths_for(&window, "UPDATE")?;
    let (run, update) = shell.updates.with(Machine::download)??;
    shell.updates.tell(&app);
    let task = tauri::async_runtime::spawn(async move {
        let shell = app.state::<Shell>();
        let updates = &shell.updates;
        let received = |bytes, size| {
            if updates.with(|machine| machine.received(run, bytes, size)) == Ok(true) {
                updates.tell(&app);
            }
        };
        let end = update.download(received, || ()).await;
        let end = end.map_err(|error| download_code(&error));
        let _ = updates.with(|machine| machine.finished(run, end));
        updates.tell(&app);
    });
    if let Ok(mut download) = shell.updates.download.lock() {
        *download = Some(task);
    }
    Ok(())
}

/// Stops the download; the version stays on offer.
#[tauri::command]
pub fn update_cancel(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    app: AppHandle,
) -> Result<(), String> {
    shell.paths_for(&window, "UPDATE")?;
    if let Some(task) = shell
        .updates
        .download
        .lock()
        .ok()
        .and_then(|mut d| d.take())
    {
        task.abort();
    }
    shell
        .updates
        .with(|machine| machine.finished(machine.run, Err("UPDATE_CANCELLED")))?;
    shell.updates.tell(&app);
    Ok(())
}

/// Closes the application, runs the downloaded installer and lets it open the new version.
/// `async`: a window made from a synchronous command would deadlock WebView2.
#[tauri::command]
pub async fn update_install(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    app: AppHandle,
) -> Result<(), String> {
    shell.paths_for(&window, "UPDATE")?;
    // First, so that no job can start between the question and the closing.
    let (update, package) = shell.updates.with(Machine::install)??;
    // Closing the application would stop either job half-way.
    let busy = if shell.backups.running() {
        Some("BACKUP_BUSY")
    } else if shell.models.running() {
        Some("MODELS_BUSY")
    } else {
        None
    };
    if let Some(code) = busy {
        shell
            .updates
            .with(|machine| machine.not_installed(update, package, None))?;
        return Err(code.into());
    }
    let _ = crate::open_splash(&app, crate::UPDATE_WINDOW, "splash-update.html");
    let _ = window.hide();
    // A thread of its own: stopping the runtime takes long, and the splash must paint meanwhile.
    std::thread::spawn(move || {
        // Returns only when the installer did not start: otherwise the process ends in it.
        let _ = update.install(&package);
        let updates = &app.state::<Shell>().updates;
        if updates.closed.load(Ordering::SeqCst) {
            let failed = app.clone();
            let _ = app.run_on_main_thread(move || {
                native::error_box(TITLE, INSTALL_FAILED);
                failed.exit(1);
            });
            return;
        }
        // The installer could not even be written to disk, and nothing was closed for it.
        let _ = updates
            .with(|machine| machine.not_installed(update, package, Some("UPDATE_INSTALL_FAILED")));
        updates.tell(&app);
        let _ = window.show();
        if let Some(splash) = app.get_webview_window(crate::UPDATE_WINDOW) {
            let _ = splash.close();
        }
    });
    Ok(())
}

/// The last thing before the installer starts: the same order as an ordinary close, then
/// whatever else this process started ends, as its job would end it, so that no file of the
/// installation is in use. The installer itself must be able to outlive this process.
fn close_for_installer(app: &AppHandle) {
    let shell = app.state::<Shell>();
    shell.updates.closed.store(true, Ordering::SeqCst);
    if let Some(runtime) = shell.runtime.get() {
        runtime.stop();
    }
    app.cleanup_before_exit();
    native::end_my_children();
    native::let_children_outlive_me();
}

#[cfg(test)]
mod tests {
    use super::{automatic, set_automatic, Machine, PREFERENCE};
    use std::fs;

    fn offered() -> Machine<u8> {
        let mut machine = Machine::new();
        machine.found(Some(("0.2.0".into(), 7)));
        machine
    }

    #[test]
    fn a_found_version_is_downloaded_then_installed_once() {
        let mut machine = offered();
        assert_eq!(machine.status()["phase"], "offered");
        assert_eq!(machine.install(), Err("UPDATE_NOT_READY"));
        let (run, item) = machine.download().unwrap();
        assert_eq!(item, 7);
        assert_eq!(machine.download(), Err("UPDATE_BUSY"));
        assert!(machine.received(run, 10, Some(200)));
        assert!(!machine.received(run, 1, Some(200)));
        let status = machine.status();
        assert_eq!(
            (&status["done"], &status["total"]),
            (&11.into(), &200.into())
        );
        machine.finished(run, Ok(vec![1]));
        assert_eq!(machine.status()["phase"], "ready");
        assert_eq!(machine.install(), Ok((7, vec![1])));
        assert_eq!(machine.status()["phase"], "installing");
        assert_eq!(machine.install(), Err("UPDATE_NOT_READY"));
    }

    #[test]
    fn an_installation_that_did_not_begin_keeps_the_package() {
        let mut machine = offered();
        let (run, _) = machine.download().unwrap();
        machine.finished(run, Ok(vec![1]));
        let (item, package) = machine.install().unwrap();
        machine.not_installed(item, package, Some("UPDATE_INSTALL_FAILED"));
        let status = machine.status();
        assert_eq!(status["phase"], "ready");
        assert_eq!(status["code"], "UPDATE_INSTALL_FAILED");
        assert_eq!(status["version"], "0.2.0");
        assert_eq!(machine.install(), Ok((7, vec![1])));
    }

    #[test]
    fn a_failed_or_stopped_download_stays_on_offer_and_reports_once() {
        let mut machine = offered();
        let (stopped, _) = machine.download().unwrap();
        machine.finished(stopped, Err("UPDATE_CANCELLED"));
        let status = machine.status();
        assert_eq!(status["phase"], "offered");
        assert_eq!(status["code"], "UPDATE_CANCELLED");
        assert_eq!(status["version"], "0.2.0");
        let (run, _) = machine.download().unwrap();
        assert!(machine.status()["code"].is_null());
        assert!(!machine.received(stopped, 5, Some(5)));
        machine.finished(stopped, Ok(vec![9]));
        assert_eq!(machine.status()["phase"], "downloading");
        machine.finished(run, Ok(vec![1]));
        assert_eq!(machine.status()["phase"], "ready");
    }

    #[test]
    fn a_later_check_never_drops_a_download() {
        let mut machine = offered();
        machine.found(None);
        assert_eq!(machine.status()["phase"], "none");
        assert!(machine.status()["version"].is_null());
        machine.found(Some(("0.2.0".into(), 7)));
        machine.download().unwrap();
        machine.found(None);
        assert_eq!(machine.status()["phase"], "downloading");
    }

    #[test]
    fn checks_after_sign_in_until_settings_turns_it_off() {
        let data = std::env::temp_dir().join(format!("cv-updates-{}", std::process::id()));
        fs::create_dir_all(&data).unwrap();
        assert!(automatic(&data));
        set_automatic(&data, false).unwrap();
        assert!(!automatic(&data));
        fs::write(data.join(PREFERENCE), "{").unwrap();
        assert!(automatic(&data));
        fs::remove_dir_all(&data).unwrap();
        assert!(set_automatic(&data, false).is_err());
    }
}
