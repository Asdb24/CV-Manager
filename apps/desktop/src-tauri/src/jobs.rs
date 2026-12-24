//! The standalone runtime's one-shot commands, and the long ones that run in the background.
//!
//! Every command is `python -m cv_api.standalone <command>` (apps/api/src/cv_api/standalone,
//! under test there). A short command answers one JSON line. A long one (a model import or
//! download, a backup) prints progress lines and then its result, and reports to the window as
//! events: `<area>-progress` with each progress line, and `<area>-done` {ok, code, result}.

use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{json, Value};

use crate::runtime::Paths;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// The arguments of one runtime command, the installation's paths included.
fn arguments(paths: &Paths, command: &[String]) -> Vec<OsString> {
    let mut list: Vec<OsString> = vec!["-I".into(), "-m".into(), "cv_api.standalone".into()];
    list.extend(command.iter().map(OsString::from));
    list.push("--payload".into());
    list.push(paths.payload.clone().into_os_string());
    list.push("--data".into());
    list.push(paths.data.clone().into_os_string());
    if let Some(bin) = &paths.postgres_bin {
        list.push("--postgres-bin".into());
        list.push(bin.clone().into_os_string());
    }
    list
}

/// A runtime command ready to start: no console window, its output read, nothing on its input.
pub fn command(paths: &Paths, arguments_of_command: &[String]) -> Command {
    let mut command = Command::new(&paths.python);
    command
        .args(arguments(paths, arguments_of_command))
        .current_dir(&paths.payload)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW);
    command
}

pub fn last_line(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .lines()
        .last()
        .unwrap_or("")
        .trim()
        .to_string()
}

/// A command run to its end: its JSON answer (the last line of its output), or its error
/// code. `unavailable` when it cannot be started, `failed` when it ends without a code.
pub fn ask(mut command: Command, unavailable: &str, failed: &str) -> Result<Value, String> {
    let output = command.output().map_err(|_| unavailable.to_string())?;
    if !output.status.success() {
        let code = last_line(&output.stderr);
        return Err(if code.is_empty() { failed.into() } else { code });
    }
    serde_json::from_str(&last_line(&output.stdout)).map_err(|_| failed.to_string())
}

/// The names one kind of background job uses: its events and its own codes.
pub struct Kind {
    pub progress: &'static str,
    pub done: &'static str,
    /// Another job of this kind still runs.
    pub busy: &'static str,
    /// The command could not be started.
    pub unavailable: &'static str,
    /// It ended without a code: it was stopped.
    pub cancelled: &'static str,
}

/// What a screen that opens while a job runs, or after it ended, needs to show.
#[derive(Default)]
struct Seen {
    /// The number of the last job started, so that a screen tells each end once.
    run: u64,
    /// The last progress line of the running job.
    progress: Option<Value>,
    /// The end of the last job, as its `done` event told it: {run, ok, code, result}.
    last: Option<Value>,
}

/// Whether a job runs, how far it is, and how the one before ended.
pub struct Snapshot {
    pub running: bool,
    pub progress: Option<Value>,
    pub last: Option<Value>,
}

/// The one job of a kind that may run at a time. The slot stays taken until the job's
/// worker has read its end and told the window: only that worker empties it, so a job that
/// starts next can never be taken for the one before.
pub struct Job {
    kind: Kind,
    slot: Mutex<Option<Child>>,
    seen: Mutex<Seen>,
}

impl Job {
    pub const fn new(kind: Kind) -> Job {
        Job {
            kind,
            slot: Mutex::new(None),
            seen: Mutex::new(Seen {
                run: 0,
                progress: None,
                last: None,
            }),
        }
    }

    fn see(&self, change: impl FnOnce(&mut Seen)) {
        if let Ok(mut seen) = self.seen.lock() {
            change(&mut seen);
        }
    }

    /// Starts `command` in the background. `emit` sends an event to the window; `finished`
    /// sees the result line of a job that succeeded, before its end is told.
    pub fn start(
        self: &Arc<Self>,
        mut command: Command,
        emit: impl Fn(&str, Value) + Send + 'static,
        finished: impl FnOnce(&Value) + Send + 'static,
    ) -> Result<(), String> {
        let unavailable = self.kind.unavailable;
        let mut slot = self.slot.lock().map_err(|_| unavailable.to_string())?;
        if slot.is_some() {
            return Err(self.kind.busy.into());
        }
        let mut child = command.spawn().map_err(|_| unavailable.to_string())?;
        let stdout = child.stdout.take().ok_or(unavailable)?;
        let mut stderr = child.stderr.take().ok_or(unavailable)?;
        *slot = Some(child);
        self.see(|seen| {
            *seen = Seen {
                run: seen.run + 1,
                ..Seen::default()
            }
        });
        drop(slot);
        let job = Arc::clone(self);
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
                    job.see(|seen| seen.progress = Some(event.clone()));
                    emit(job.kind.progress, event);
                } else {
                    result = event;
                }
            }
            let code = errors.join().unwrap_or_default();
            // Asked without holding the slot while it runs on, so Stop is never kept waiting.
            let ended = loop {
                let Ok(mut slot) = job.slot.lock() else {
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
            let ok = ended.is_some_and(|status| status.success());
            let code = if ok {
                Value::Null
            } else if code.is_empty() {
                Value::String(job.kind.cancelled.into())
            } else {
                Value::String(code)
            };
            if ok {
                finished(&result);
            }
            // The slot is freed with the end told, under one lock: a start that waits on it
            // comes after this end, and one refused as busy always has an end still to come.
            let mut end = json!({ "ok": ok, "code": code, "result": result });
            let mut slot = job.slot.lock().ok();
            job.see(|seen| {
                end["run"] = seen.run.into();
                seen.progress = None;
                seen.last = Some(end.clone());
            });
            emit(job.kind.done, end);
            if let Some(slot) = slot.as_mut() {
                **slot = None;
            }
        });
        Ok(())
    }

    /// Whether a job is still running: a settings screen asks on every visit, since the job
    /// outlives the screen that started it.
    pub fn running(&self) -> bool {
        self.slot.lock().ok().is_some_and(|slot| slot.is_some())
    }

    /// Whether a job runs, its last progress line, and the end of the job before, read
    /// together: a screen opened after the window was away shows what it missed.
    pub fn snapshot(&self) -> Snapshot {
        let slot = self.slot.lock().ok();
        let running = slot.as_ref().is_some_and(|slot| slot.is_some());
        let (progress, last) = self
            .seen
            .lock()
            .map(|seen| (seen.progress.clone(), seen.last.clone()))
            .unwrap_or_default();
        drop(slot);
        Snapshot {
            running,
            progress: if running { progress } else { None },
            last: if running { None } else { last },
        }
    }

    /// Stops the running job; its end is still told, with the `cancelled` code.
    pub fn cancel(&self) {
        if let Ok(mut slot) = self.slot.lock() {
            if let Some(child) = slot.as_mut() {
                let _ = child.kill();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{arguments, Job, Kind};
    use crate::runtime::Paths;
    use serde_json::Value;
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    use std::process::{Command, Stdio};
    use std::sync::mpsc::{channel, Receiver};
    use std::sync::Arc;
    use std::time::Duration;

    const KIND: Kind = Kind {
        progress: "test-progress",
        done: "test-done",
        busy: "TEST_BUSY",
        unavailable: "TEST_UNAVAILABLE",
        cancelled: "TEST_CANCELLED",
    };

    fn shell(line: &str) -> Command {
        let mut command = Command::new("cmd");
        command
            .raw_arg(format!("/D /C \"{line}\""))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        command
    }

    type Events = Receiver<(String, Value)>;

    fn start(job: &Arc<Job>, command: Command) -> (Result<(), String>, Events, Receiver<Value>) {
        let (events, heard) = channel();
        let (results, finished) = channel();
        let started = job.start(
            command,
            move |name, value| {
                let _ = events.send((name.to_string(), value));
            },
            move |result| {
                let _ = results.send(result.clone());
            },
        );
        (started, heard, finished)
    }

    fn done(heard: &Events) -> Value {
        loop {
            let (name, value) = heard
                .recv_timeout(Duration::from_secs(30))
                .expect("the job ends");
            if name == "test-done" {
                return value;
            }
        }
    }

    #[test]
    fn arguments_name_the_command_and_the_installation() {
        let mut paths = Paths {
            python: PathBuf::from(r"C:\cài\python\python.exe"),
            payload: PathBuf::from(r"C:\cài"),
            data: PathBuf::from(r"C:\Dữ liệu"),
            postgres_bin: None,
        };
        let command = ["backup".to_string(), "--to".into(), r"E:\Sao lưu".into()];
        let listed: Vec<String> = arguments(&paths, &command)
            .into_iter()
            .map(|value| value.to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            listed,
            [
                "-I",
                "-m",
                "cv_api.standalone",
                "backup",
                "--to",
                r"E:\Sao lưu",
                "--payload",
                r"C:\cài",
                "--data",
                r"C:\Dữ liệu",
            ]
        );
        paths.postgres_bin = Some(PathBuf::from(r"C:\pg\bin"));
        let listed = arguments(&paths, &command);
        assert_eq!(listed[listed.len() - 2], "--postgres-bin");
        assert_eq!(listed[listed.len() - 1], r"C:\pg\bin");
    }

    #[test]
    fn progress_then_the_result_of_a_job_that_succeeds() {
        let job = Arc::new(Job::new(KIND));
        let (started, heard, finished) = start(
            &job,
            shell(
                r#"echo {"event":"progress","stage":"journal"}& echo not json& echo {"backup":{"documents":2}}"#,
            ),
        );
        started.unwrap();
        let (name, progress) = heard.recv_timeout(Duration::from_secs(30)).unwrap();
        assert_eq!(name, "test-progress");
        assert_eq!(progress["stage"], "journal");
        let end = done(&heard);
        assert_eq!(end["ok"], true);
        assert!(end["code"].is_null());
        assert_eq!(end["result"]["backup"]["documents"], 2);
        assert_eq!(finished.try_recv().unwrap()["backup"]["documents"], 2);
        assert!(!job.running());
    }

    #[test]
    fn a_result_is_kept_before_its_end_is_told() {
        let job = Arc::new(Job::new(KIND));
        let (order, heard) = channel();
        let finishing = order.clone();
        job.start(
            shell(r#"echo {"backup":{"documents":1}}"#),
            move |name, _| {
                let _ = order.send(name.to_string());
            },
            move |_| {
                let _ = finishing.send("finished".to_string());
            },
        )
        .unwrap();
        let first = heard.recv_timeout(Duration::from_secs(30)).unwrap();
        let second = heard.recv_timeout(Duration::from_secs(30)).unwrap();
        assert_eq!([first, second], ["finished", "test-done"]);
    }

    #[test]
    fn a_refusal_ends_with_its_code_and_nothing_finished() {
        let job = Arc::new(Job::new(KIND));
        let (started, heard, finished) = start(&job, shell("echo BACKUP_NO_ROOM 1>&2& exit 3"));
        started.unwrap();
        let end = done(&heard);
        assert_eq!(end["ok"], false);
        assert_eq!(end["code"], "BACKUP_NO_ROOM");
        assert!(finished.try_recv().is_err());
    }

    /// One process, so that stopping it closes its output.
    fn long() -> Command {
        let mut long = Command::new("ping");
        long.args(["-n", "30", "127.0.0.1"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        long
    }

    #[test]
    fn one_job_at_a_time_and_the_slot_frees_only_after_the_end_is_told() {
        let job = Arc::new(Job::new(KIND));
        let watcher = Arc::clone(&job);
        let (told, heard) = channel();
        // When the end is told, whether the slot could already be taken by another start.
        job.start(
            long(),
            move |name, value| {
                if name == "test-done" {
                    let free = matches!(watcher.slot.try_lock(), Ok(slot) if slot.is_none());
                    let _ = told.send((free, value));
                }
            },
            |_| {},
        )
        .unwrap();
        assert!(job.running());
        let (second, _, _) = start(&job, shell("echo {}"));
        assert_eq!(second, Err("TEST_BUSY".to_string()));
        job.cancel();
        let (free_when_told, end) = heard.recv_timeout(Duration::from_secs(30)).unwrap();
        assert!(!free_when_told, "the slot was free before the end was told");
        assert_eq!(end["ok"], false);
        assert_eq!(end["code"], "TEST_CANCELLED");
        let (third, heard, _) = start(&job, shell("echo {}"));
        third.unwrap();
        assert_eq!(done(&heard)["ok"], true);
    }

    #[test]
    fn a_screen_opened_later_sees_the_progress_then_the_end() {
        let job = Arc::new(Job::new(KIND));
        let (started, heard, _) = start(
            &job,
            shell(
                r#"echo {"event":"progress","stage":"database"}& ping -n 30 127.0.0.1 >nul 2>nul"#,
            ),
        );
        started.unwrap();
        let (name, _) = heard.recv_timeout(Duration::from_secs(30)).unwrap();
        assert_eq!(name, "test-progress");
        let running = job.snapshot();
        assert!(running.running);
        assert_eq!(running.progress.unwrap()["stage"], "database");
        assert!(running.last.is_none());
        job.cancel();
        done(&heard);
        let ended = job.snapshot();
        assert!(!ended.running);
        assert!(ended.progress.is_none());
        let last = ended.last.unwrap();
        assert_eq!(last["code"], "TEST_CANCELLED");
        assert_eq!(last["run"], 1);
        // A new job forgets how the one before ended.
        let (again, heard, _) = start(&job, long());
        again.unwrap();
        assert!(job.snapshot().last.is_none());
        job.cancel();
        assert_eq!(done(&heard)["run"], 2);
    }

    #[test]
    fn a_command_that_cannot_start_leaves_the_slot_free() {
        let job = Arc::new(Job::new(KIND));
        let (started, _, _) = start(&job, Command::new(r"C:\nowhere\missing.exe"));
        assert_eq!(started, Err("TEST_UNAVAILABLE".to_string()));
        assert!(!job.running());
    }
}
