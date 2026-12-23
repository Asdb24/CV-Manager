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

use crate::backups;
use crate::jobs::{self, Job, Kind, Snapshot};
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

/// Attaches the background job's state (`busy`, `progress`, `last`) to a `models-status` answer.
pub fn attach_job(mut status: Value, job: Snapshot) -> Value {
    status["busy"] = Value::Bool(job.running);
    status["progress"] = job.progress.unwrap_or(Value::Null);
    status["last"] = job.last.unwrap_or(Value::Null);
    status
}

/// Command arguments for importing the model pack from a folder typed in the panel.
pub fn import_arguments(folder: &str) -> Result<Vec<String>, String> {
    let folder = backups::checked_folder(folder, "MODEL_SOURCE_INVALID")?;
    Ok(vec![
        "models-import".to_string(),
        "--from".to_string(),
        folder,
    ])
}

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
    use super::{attach_job, import_arguments, import_files_arguments};
    use crate::jobs::Snapshot;
    use serde_json::json;
    use std::collections::BTreeMap;

    #[test]
    fn attach_job_records_running_progress_and_last_outcome() {
        let base = || json!({ "folder": r"C:\data\models", "models": [] });

        let running = attach_job(
            base(),
            Snapshot {
                running: true,
                progress: Some(json!({
                    "event": "progress",
                    "file": "a.gguf",
                    "done": 64,
                    "total": 128,
                })),
                last: None,
            },
        );
        assert_eq!(running["folder"], r"C:\data\models");
        assert_eq!(running["busy"], true);
        assert_eq!(running["progress"]["file"], "a.gguf");
        assert_eq!(running["progress"]["done"], 64);
        assert!(running["last"].is_null());

        let finished = attach_job(
            base(),
            Snapshot {
                running: false,
                progress: None,
                last: Some(json!({
                    "ok": false,
                    "code": "MODEL_DOWNLOAD_FAILED",
                    "result": null,
                })),
            },
        );
        assert_eq!(finished["busy"], false);
        assert!(finished["progress"].is_null());
        assert_eq!(finished["last"]["ok"], false);
        assert_eq!(finished["last"]["code"], "MODEL_DOWNLOAD_FAILED");

        let idle = attach_job(
            base(),
            Snapshot {
                running: false,
                progress: None,
                last: None,
            },
        );
        assert_eq!(idle["busy"], false);
        assert!(idle["progress"].is_null());
        assert!(idle["last"].is_null());
    }

    #[test]
    fn import_arguments_accepts_full_paths_and_rejects_options_or_relative_paths() {
        for good in [
            r"E:\CV-Manager-models",
            r"  E:\CV-Manager-models  ",
            "E:/CV-Manager-models",
            r"\\máy-chủ\chia sẻ\CV-Manager-models",
        ] {
            assert_eq!(
                import_arguments(good),
                Ok(vec![
                    "models-import".to_string(),
                    "--from".to_string(),
                    good.trim().to_string(),
                ]),
                "{good}"
            );
        }
        for bad in [
            "",
            "   ",
            r"- E:\CV-Manager-models",
            "--verify",
            "CV-Manager-models",
            r"..\models",
            r"\CV-Manager-models",
            "E:CV-Manager-models",
            r"\\?\E:\CV-Manager-models",
            r"\\.\PhysicalDrive0",
            "E:\\CV-Manager\nmodels",
        ] {
            assert_eq!(
                import_arguments(bad),
                Err("MODEL_SOURCE_INVALID".to_string()),
                "unexpected result for {bad:?}"
            );
        }
    }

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
