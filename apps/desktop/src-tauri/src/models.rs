//! The AI model pack commands: what is installed, where a pack is, import, download, cancel.
//!
//! All the work is `python -m cv_api.standalone models-*` (apps/api/src/cv_api/standalone/
//! models.py, under test there). A short command answers one JSON line; an import or a
//! download runs in the background (jobs.rs) and reports to the window as events:
//! `models-progress` {file, done, total} and `models-done` {ok, code, result}.

use std::sync::Arc;

use serde_json::Value;
use tauri::{AppHandle, Emitter};

use crate::jobs::{self, Job, Kind};
use crate::runtime::Paths;

/// The one import or download that may run at a time.
pub const KIND: Kind = Kind {
    progress: "models-progress",
    done: "models-done",
    busy: "MODELS_BUSY",
    unavailable: "MODELS_UNAVAILABLE",
    cancelled: "MODELS_CANCELLED",
};

/// A short command (`models-status`, `models-find`): its JSON answer, or its error code.
pub fn ask(paths: &Paths, arguments: &[String]) -> Result<Value, String> {
    jobs::ask(
        jobs::command(paths, arguments),
        "MODELS_UNAVAILABLE",
        "MODELS_FAILED",
    )
}

/// Starts an import or a download in the background.
pub fn start(
    job: &Arc<Job>,
    paths: &Paths,
    arguments: &[String],
    app: AppHandle,
) -> Result<(), String> {
    job.start(
        jobs::command(paths, arguments),
        move |name, value| {
            let _ = app.emit(name, value);
        },
        |_| {},
    )
}
