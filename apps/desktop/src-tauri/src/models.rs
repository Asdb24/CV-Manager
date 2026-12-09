//! The AI model pack commands: what is installed, where a pack is, import, download, cancel.
//!
//! All the work is `python -m cv_api.standalone models-*` (apps/api/src/cv_api/standalone/
//! models.py, under test there). A short command answers one JSON line; an import or a
//! download runs in the background and reports to the window as events:
//! `models-progress` {file, done, total} and `models-done` {ok, code, result}.

use std::io::{BufRead, BufReader, Read};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::runtime::Paths;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// The one import or download that may run at a time. The slot stays taken until the job's
/// worker has read its end and told the window: only that worker empties it, so a job that
/// starts next can never be taken for the one before.
#[derive(Default)]
pub struct Models {
    job: Mutex<Option<Child>>,
}

fn command(paths: &Paths, arguments: &[String]) -> Command {
    let mut command = Command::new(&paths.python);
    command
        .args(["-I", "-m", "cv_api.standalone"])
        .args(arguments)
        .arg("--payload")
        .arg(&paths.payload)
        .arg("--data")
        .arg(&paths.data)
        .current_dir(&paths.payload)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW);
    command
}

fn last_line(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .lines()
        .last()
        .unwrap_or("")
        .trim()
        .to_string()
}

/// A short command (`models-status`, `models-find`): its JSON answer, or its error code.
pub fn ask(paths: &Paths, arguments: &[String]) -> Result<Value, String> {
    let output = command(paths, arguments)
        .output()
        .map_err(|_| "MODELS_UNAVAILABLE".to_string())?;
    if !output.status.success() {
        let code = last_line(&output.stderr);
        return Err(if code.is_empty() {
            "MODELS_FAILED".into()
        } else {
            code
        });
    }
    serde_json::from_str(&last_line(&output.stdout)).map_err(|_| "MODELS_FAILED".to_string())
}

impl Models {
    /// Starts an import or a download in the background.
    pub fn start(
        self: &Arc<Self>,
        paths: &Paths,
        arguments: &[String],
        app: AppHandle,
    ) -> Result<(), String> {
        let mut slot = self
            .job
            .lock()
            .map_err(|_| "MODELS_UNAVAILABLE".to_string())?;
        if slot.is_some() {
            return Err("MODELS_BUSY".into());
        }
        let mut child = command(paths, arguments)
            .spawn()
            .map_err(|_| "MODELS_UNAVAILABLE".to_string())?;
        let stdout = child.stdout.take().ok_or("MODELS_UNAVAILABLE")?;
        let mut stderr = child.stderr.take().ok_or("MODELS_UNAVAILABLE")?;
        *slot = Some(child);
        drop(slot);
        let models = Arc::clone(self);
        thread::spawn(move || {
            let errors = thread::spawn(move || {
                let mut text = Vec::new();
                let _ = stderr.read_to_end(&mut text);
                last_line(&text)
            });
            let mut result = Value::Null;
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                let Ok(event) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if event["event"] == "progress" {
                    let _ = app.emit("models-progress", event);
                } else {
                    result = event;
                }
            }
            let code = errors.join().unwrap_or_default();
            // Asked without holding the slot while it runs on, so Stop is never kept waiting.
            let finished = loop {
                let Ok(mut slot) = models.job.lock() else {
                    break None;
                };
                match slot.as_mut().map(Child::try_wait) {
                    Some(Ok(None)) => {}
                    Some(Ok(Some(status))) => break Some(status),
                    _ => break None,
                }
                drop(slot);
                thread::sleep(Duration::from_millis(50));
            };
            let ok = finished.is_some_and(|status| status.success());
            let code = if ok {
                Value::Null
            } else if code.is_empty() {
                // Ended without a code: it was cancelled.
                Value::String("MODELS_CANCELLED".into())
            } else {
                Value::String(code)
            };
            // The slot is freed with the end told, under one lock: a start that waits on it
            // comes after this end, and one refused as busy always has an end still to come.
            let mut slot = models.job.lock().ok();
            let _ = app.emit(
                "models-done",
                json!({ "ok": ok, "code": code, "result": result }),
            );
            if let Some(slot) = slot.as_mut() {
                **slot = None;
            }
        });
        Ok(())
    }

    /// Whether an import or a download is still running: the settings screen asks on every
    /// visit, since the job outlives the screen that started it.
    pub fn running(&self) -> bool {
        self.job.lock().ok().is_some_and(|slot| slot.is_some())
    }

    /// Stops the running import or download; a download resumes from its partial file later.
    pub fn cancel(&self) {
        if let Ok(mut slot) = self.job.lock() {
            if let Some(child) = slot.as_mut() {
                let _ = child.kill();
            }
        }
    }
}
