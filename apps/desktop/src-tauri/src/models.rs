//! The AI model pack commands: status, drive scan, import from a folder or files, download, cancel.
//!
//! All the work is `python -m cv_api.standalone models-*` (apps/api/src/cv_api/standalone/
//! models.py, under test there). A short command answers one JSON line; an import, download or
//! drive scan runs in the background (jobs.rs) and reports to the window as events:
//! `models-progress` {file, done, total} and `models-done` {ok, code, result}, or
//! `models-scan-progress` {place, folders, found} and `models-scan-done` {ok, code, result}.

use std::collections::BTreeMap;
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

/// The one drive scan that may run at a time, separate from import and download.
pub const SCAN: Kind = Kind {
    progress: "models-scan-progress",
    done: "models-scan-done",
    busy: "MODELS_SCAN_BUSY",
    unavailable: "MODELS_UNAVAILABLE",
    cancelled: "MODELS_SCAN_CANCELLED",
};

/// Command arguments for importing individual model files (`--file role=path`).
pub fn import_files_arguments(files: &BTreeMap<String, String>) -> Vec<String> {
    let mut arguments = Vec::with_capacity(1 + files.len() * 2);
    arguments.push("models-import-files".to_string());
    for (role, path) in files {
        arguments.push("--file".to_string());
        arguments.push(format!("{role}={path}"));
    }
    arguments
}

/// A short command (`models-status`): its JSON answer, or its error code.
pub fn ask(paths: &Paths, arguments: &[String]) -> Result<Value, String> {
    jobs::ask(
        jobs::command(paths, arguments),
        "MODELS_UNAVAILABLE",
        "MODELS_FAILED",
    )
}

/// Starts an import, download or drive scan in the background.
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

#[cfg(test)]
mod tests {
    use super::import_files_arguments;
    use std::collections::BTreeMap;

    #[test]
    fn import_files_arguments_emit_one_flag_per_role_in_order() {
        let mut files = BTreeMap::new();
        files.insert("ai2".to_string(), r"E:\folder\beta.gguf".to_string());
        files.insert("ai1".to_string(), r"D:\a=b\alpha.gguf".to_string());
        assert_eq!(
            import_files_arguments(&files),
            [
                "models-import-files",
                "--file",
                r"ai1=D:\a=b\alpha.gguf",
                "--file",
                r"ai2=E:\folder\beta.gguf",
            ]
        );
        assert_eq!(
            import_files_arguments(&BTreeMap::new()),
            ["models-import-files"]
        );
    }
}
