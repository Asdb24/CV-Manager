//! The one child process of an installed copy: `python -m cv_api.standalone run`.
//!
//! It prepares the installation, runs the API and the database server, and prints one JSON
//! event per line; it takes `PROOF` and `STOP` on stdin and stops everything when stdin
//! closes. All the lifecycle logic and its tests live in Python (apps/api/src/cv_api/
//! standalone); this side starts it, reads it, asks it for a proof, and stops it.

use std::io::{BufRead, BufReader, Read, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde_json::Value;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const PROOF_WAIT: Duration = Duration::from_secs(60);
const STOP_WAIT: Duration = Duration::from_secs(90);

/// Where the installed copy's parts are. Development runs of the shell point at a payload
/// built from the repository through environment variables; an installed copy finds its
/// payload next to the executable.
#[derive(Clone)]
pub struct Paths {
    pub python: PathBuf,
    pub payload: PathBuf,
    pub data: PathBuf,
    pub postgres_bin: Option<PathBuf>,
}

impl Paths {
    pub fn find(resources: Option<PathBuf>, data: Option<PathBuf>) -> Option<Paths> {
        let resources = resources.map(plain);
        let data = std::env::var_os("CV_STANDALONE_DATA")
            .map(PathBuf::from)
            .or(data)
            .map(plain)?;
        if let Some(payload) = std::env::var_os("CV_STANDALONE_PAYLOAD")
            .map(PathBuf::from)
            .map(plain)
        {
            let python = std::env::var_os("CV_STANDALONE_PYTHON")
                .map(PathBuf::from)
                .map(plain)
                .unwrap_or_else(|| payload.join("python").join("python.exe"));
            let postgres_bin = std::env::var_os("CV_STANDALONE_POSTGRES_BIN")
                .map(PathBuf::from)
                .map(plain);
            return Some(Paths {
                python,
                payload,
                data,
                postgres_bin,
            });
        }
        let payload = resources?.join("payload");
        if !payload.join("release.json").is_file() {
            return None;
        }
        Some(Paths {
            python: payload.join("python").join("python.exe"),
            payload,
            data,
            postgres_bin: None,
        })
    }

    pub fn logs(&self) -> PathBuf {
        self.data.join("logs")
    }
}

/// A drive path without the verbatim prefix Tauri's path resolver returns (`\\?\C:\...`).
/// PostgreSQL's programs cannot run from such a path: initdb fails to start `postgres -V`
/// from it. A UNC path (`\\?\UNC\...`) is left alone; the document store refuses it anyway.
pub fn plain(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest)
            if rest.len() >= 3
                && rest.as_bytes()[0].is_ascii_alphabetic()
                && rest[1..].starts_with(r":\") =>
        {
            PathBuf::from(rest)
        }
        _ => path,
    }
}

/// What the shell waits for while the splash window shows.
pub enum Startup {
    /// The API answers; `client` is the client configuration to inject.
    Ready { client: String, origin: String },
    /// `run` ended or refused; the code is what it printed on stderr.
    Failed(String),
}

/// The request waiting for `run`'s answer, and how many timed-out requests are still owed one.
#[derive(Default)]
struct ProofSlot {
    waiting: Option<Sender<Result<String, String>>>,
    late: u32,
}

pub struct Runtime {
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Child>,
    proof: Mutex<ProofSlot>,
    asking: Mutex<()>,
    /// Set by `stop`: the end of `run` that follows is the shutdown, not a failure.
    stopping: AtomicBool,
    /// The installation's log folder, for the warnings `run` reports while it runs.
    logs: PathBuf,
}

fn arguments(paths: &Paths) -> Vec<std::ffi::OsString> {
    let mut list: Vec<std::ffi::OsString> = vec![
        "-I".into(),
        "-m".into(),
        "cv_api.standalone".into(),
        "run".into(),
        "--payload".into(),
        paths.payload.clone().into_os_string(),
        "--data".into(),
        paths.data.clone().into_os_string(),
    ];
    if let Some(bin) = &paths.postgres_bin {
        list.push("--postgres-bin".into());
        list.push(bin.clone().into_os_string());
    }
    list
}

impl Runtime {
    /// Starts `run`; the receiver gets the startup outcome once.
    pub fn start(paths: &Paths) -> Result<(Arc<Runtime>, Receiver<Startup>), String> {
        let mut child = Command::new(&paths.python)
            .args(arguments(paths))
            .current_dir(&paths.payload)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|_| "RUNTIME_START_FAILED".to_string())?;
        let stdout = child.stdout.take().ok_or("RUNTIME_START_FAILED")?;
        let stderr = child.stderr.take().ok_or("RUNTIME_START_FAILED")?;
        let runtime = Arc::new(Runtime {
            stdin: Mutex::new(child.stdin.take()),
            child: Mutex::new(child),
            proof: Mutex::new(ProofSlot::default()),
            asking: Mutex::new(()),
            stopping: AtomicBool::new(false),
            logs: paths.logs(),
        });
        let (startup, outcome) = channel();
        // `run` prints the code of a failure on stderr; that pipe ends when the process does.
        let code = thread::spawn(move || {
            let mut text = String::new();
            let _ = BufReader::new(stderr).read_to_string(&mut text);
            text.lines().last().unwrap_or("").trim().to_string()
        });
        let reader = Arc::clone(&runtime);
        thread::spawn(move || reader.read(stdout, &startup, code));
        Ok((runtime, outcome))
    }

    fn read(&self, stdout: impl Read, startup: &Sender<Startup>, code: JoinHandle<String>) {
        let mut prepared: Option<(String, String)> = None;
        let mut started = false;
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            let Ok(event) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            match event["event"].as_str() {
                Some("prepared") => {
                    let origin = event["api_origin"].as_str().unwrap_or("").to_string();
                    prepared = Some((event["client"].to_string(), origin));
                }
                Some("ready") if !started => {
                    if let Some((client, origin)) = prepared.take() {
                        started = true;
                        let _ = startup.send(Startup::Ready { client, origin });
                    }
                }
                Some("proof") => self.answer(Ok(event["startup"].as_str().unwrap_or("").into())),
                Some("refused") => self.answer(Err(event["code"].as_str().unwrap_or("").into())),
                // Nothing in the window shows these yet; the log keeps them for support.
                Some("warning") => record_warning(&self.logs, event["code"].as_str().unwrap_or("")),
                _ => {}
            }
        }
        // End of output: `run` has finished; its last stderr line is the reason.
        let reason = code.join().unwrap_or_default();
        self.answer_stopped();
        if self.stopping.load(Ordering::SeqCst) {
            return;
        }
        let _ = startup.send(Startup::Failed(if reason.is_empty() {
            "RUNTIME_STOPPED".into()
        } else {
            reason
        }));
    }

    /// An answer of `run` to a PROOF line. `run` answers in order, so an answer that arrives
    /// after its request timed out belongs to that request, not to the one waiting now.
    fn answer(&self, value: Result<String, String>) {
        if let Ok(mut slot) = self.proof.lock() {
            if slot.late > 0 {
                slot.late -= 1;
                return;
            }
            if let Some(sender) = slot.waiting.take() {
                let _ = sender.send(value);
            }
        }
    }

    /// `run` has ended: whoever waits gets that, whatever is still owed.
    fn answer_stopped(&self) {
        if let Ok(mut slot) = self.proof.lock() {
            if let Some(sender) = slot.waiting.take() {
                let _ = sender.send(Err("RUNTIME_STOPPED".into()));
            }
        }
    }

    fn command(&self, line: &str) -> bool {
        let Ok(mut stdin) = self.stdin.lock() else {
            return false;
        };
        let Some(pipe) = stdin.as_mut() else {
            return false;
        };
        pipe.write_all(line.as_bytes()).is_ok() && pipe.flush().is_ok()
    }

    /// The one-time authority to create the first administrator; one request at a time.
    pub fn proof(&self) -> Result<String, String> {
        let _one = self.asking.lock().map_err(|_| "PROOF_UNAVAILABLE")?;
        let (sender, receiver) = channel();
        self.proof.lock().map_err(|_| "PROOF_UNAVAILABLE")?.waiting = Some(sender);
        if !self.command("PROOF\n") {
            return Err("RUNTIME_STOPPED".into());
        }
        match receiver.recv_timeout(PROOF_WAIT) {
            Ok(answer) => answer,
            Err(_) => {
                if let Ok(mut slot) = self.proof.lock() {
                    // Still unanswered: its answer, if it comes, must be dropped.
                    if slot.waiting.take().is_some() {
                        slot.late += 1;
                    }
                }
                Err("PROOF_UNAVAILABLE".into())
            }
        }
    }

    /// Stops `run` in order (API, then database) and waits for it, killing it only when it
    /// does not finish in time.
    pub fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        let _ = self.command("STOP\n");
        let deadline = Instant::now() + STOP_WAIT;
        while Instant::now() < deadline {
            if let Ok(mut child) = self.child.lock() {
                if matches!(child.try_wait(), Ok(Some(_))) {
                    return;
                }
            }
            thread::sleep(Duration::from_millis(200));
        }
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
        }
    }
}

/// A warning of `run` (the privacy fence journal repaired, or not written), one line in
/// `logs/desktop-shell.log` with the time in seconds since 1970. Only a code is written.
fn record_warning(logs: &Path, code: &str) {
    let valid = (3..=64).contains(&code.len())
        && code.starts_with(|c: char| c.is_ascii_uppercase())
        && code
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
    if !valid {
        return;
    }
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or_default();
    if let Ok(mut log) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(logs.join("desktop-shell.log"))
    {
        let _ = writeln!(log, "{seconds} warning {code}");
    }
}

/// The text shown when the installed copy cannot start.
pub fn failure_text(code: &str, logs: &Path) -> String {
    let reason = match code {
        "ALREADY_RUNNING" | "API_ALREADY_RUNNING" => {
            "Ứng dụng đang chạy trong một cửa sổ khác của tài khoản này."
        }
        "SECRETS_UNREADABLE" | "SECRETS_MISSING" => {
            "Không mở được khóa của dữ liệu. Thư mục dữ liệu có thể đã được chép từ máy hoặc tài khoản Windows khác. Có thể đặt lại khóa cho tài khoản Windows này bằng lệnh recover-secrets; dữ liệu không bị xóa."
        }
        "SECRETS_REJECTED" => {
            "Khóa của dữ liệu đọc được nhưng cơ sở dữ liệu không chấp nhận. Có thể đặt lại khóa cho tài khoản Windows này bằng lệnh recover-secrets; dữ liệu không bị xóa."
        }
        "RESTORE_ROLLBACK_FAILED" => {
            "Khôi phục bị dừng giữa chừng và chưa đưa được dữ liệu cũ về. Đừng xóa tệp restore-state.json hay thư mục restore trong thư mục dữ liệu; hãy mở lại ứng dụng để thử hoàn tác, hoặc liên hệ người hỗ trợ."
        }
        "RESTORE_COPY_FAILED" => {
            "Không chép được tệp từ bản sao lưu: ổ chứa bản sao lưu bị rút ra hoặc đọc lỗi, hoặc ổ dữ liệu đầy hay không ghi được. Bản sao lưu không bị coi là hỏng và dữ liệu hiện tại được giữ nguyên; hãy kiểm tra hai ổ đĩa rồi thử lại."
        }
        "BACKUP_IN_PROGRESS" => {
            "Đang sao lưu hoặc khôi phục dữ liệu bằng lệnh. Chờ lệnh chạy xong rồi mở lại ứng dụng."
        }
        "RESTORE_UNFINISHED" => {
            "Đã khôi phục dữ liệu nhưng chưa đưa xong tệp hồ sơ vào kho tài liệu. Đừng xóa tệp restore-state.json hay thư mục restore trong thư mục dữ liệu; cắm lại ổ chứa bản sao lưu rồi mở lại ứng dụng. Nếu ổ mang tên khác lần trước, chạy lệnh restore --from với thư mục bản sao lưu đó (hướng dẫn vận hành mục 8)."
        }
        "RESTORE_FAILED" => {
            "Không khôi phục được. Dữ liệu hiện tại được giữ nguyên. Chi tiết trong nhật ký (restore.log)."
        }
        "RESTORE_NO_ROOM" => {
            "Ổ chứa dữ liệu không đủ chỗ để khôi phục (cần giữ cả bản hiện tại cho tới khi khôi phục xong). Hãy giải phóng thêm dung lượng rồi yêu cầu khôi phục lại trong Cài đặt. Dữ liệu hiện tại được giữ nguyên."
        }
        "RESTORE_DOCUMENTS_INCOMPLETE" => {
            "Bản sao lưu thiếu tệp hồ sơ mà cơ sở dữ liệu của nó cần. Dữ liệu hiện tại được giữ nguyên."
        }
        "RESTORE_JOURNAL_NOT_SYNCED" => {
            "Không đọc được cơ sở dữ liệu hiện tại nên chưa đối chiếu được nhật ký xóa, và ứng dụng chưa khôi phục. Nếu ứng dụng cũng không mở được, làm theo hướng dẫn vận hành mục 8, phần khi cơ sở dữ liệu hỏng hẳn."
        }
        "RESTORE_JOURNAL_UNAVAILABLE" => {
            "Không đọc được cơ sở dữ liệu hiện tại và nhật ký xóa cũng mất hoặc hỏng, nên ứng dụng không khôi phục để tránh làm sống lại dữ liệu đã xóa. Hãy liên hệ người hỗ trợ."
        }
        "BACKUP_NOT_FOUND" => {
            "Không tìm thấy bản sao lưu ở thư mục đã chọn. Nếu bản sao lưu nằm trên ổ rời, hãy cắm lại ổ rồi yêu cầu khôi phục lại trong Cài đặt. Dữ liệu hiện tại được giữ nguyên."
        }
        "BACKUP_UNSUPPORTED_FORMAT" => {
            "Bản sao lưu có định dạng mà phiên bản này không đọc được. Dữ liệu hiện tại được giữ nguyên."
        }
        "BACKUP_DAMAGED" => {
            "Bản sao lưu bị hỏng hoặc thiếu tệp (không khớp mã kiểm tra). Dữ liệu hiện tại được giữ nguyên."
        }
        "BACKUP_NEWER_THAN_APPLICATION" => {
            "Bản sao lưu do một phiên bản mới hơn của ứng dụng tạo. Hãy cài phiên bản đó rồi khôi phục. Dữ liệu hiện tại được giữ nguyên."
        }
        "BACKUP_FROM_OTHER_INSTALLATION" => {
            "Bản sao lưu thuộc một bản cài khác (máy, tài khoản Windows hay thư mục dữ liệu khác). Phiên bản này chỉ khôi phục tại chỗ. Dữ liệu hiện tại được giữ nguyên."
        }
        "BACKUP_BUSY" => {
            "Đang có một lần sao lưu hoặc khôi phục khác chạy bằng lệnh. Hãy chờ nó xong."
        }
        "PRE_UPGRADE_COPY_MISSING" => {
            "Không còn bản sao trước khi nâng cấp (bản này tự xóa sau 7 ngày hoặc sau một lần xóa ứng viên)."
        }
        "PRE_UPGRADE_NOT_FOR_THIS_VERSION" => {
            "Bản sao trước khi nâng cấp không dành cho phiên bản này. Chỉ phiên bản đã dùng trước lần nâng cấp mới khôi phục được nó."
        }
        "CLUSTER_VERSION_UNSUPPORTED" => {
            "Bản sao lưu hoặc dữ liệu dùng một phiên bản PostgreSQL mà bản cài này không chạy được."
        }
        "PATH_NOT_SUPPORTED_BY_POSTGRESQL" => {
            "Đường dẫn thư mục dữ liệu có ký tự mà cơ sở dữ liệu không đọc được trên máy này."
        }
        "DOCUMENT_STORAGE_ROOT_UNAVAILABLE" => {
            "Thư mục dữ liệu phải nằm trên ổ NTFS cố định của máy, không qua liên kết thư mục."
        }
        "DATABASE_NEWER_THAN_APPLICATION" => {
            "Dữ liệu đã được một phiên bản mới hơn của ứng dụng ghi. Hãy cài lại phiên bản mới đó."
        }
        "UPGRADE_BACKUP_NO_ROOM" => {
            "Ổ đĩa không đủ chỗ để sao lưu dữ liệu trước khi nâng cấp. Hãy giải phóng thêm dung lượng rồi mở lại ứng dụng. Dữ liệu chưa bị thay đổi."
        }
        "UPGRADE_BACKUP_FAILED" => {
            "Không sao lưu được dữ liệu trước khi nâng cấp nên ứng dụng chưa nâng cấp. Dữ liệu chưa bị thay đổi; hãy mở lại ứng dụng, hoặc cài lại phiên bản trước để dùng tiếp."
        }
        "UPGRADE_BACKUP_NOT_REMOVED" => {
            "Không xóa được bản sao lưu cũ trong thư mục dữ liệu (thư mục backups). Hãy đóng chương trình đang mở tệp đó rồi mở lại ứng dụng."
        }
        "ERASURE_JOURNAL_BUSY" => {
            "Nhật ký xóa dữ liệu đang được ghi bởi một tiến trình khác. Hãy thử lại."
        }
        "ERASURE_JOURNAL_DAMAGED" => {
            "Nhật ký xóa dữ liệu (erasure-journal.jsonl) bị hỏng và không dựng lại được, nên ứng dụng dừng để không làm sống lại dữ liệu đã xóa. Đừng chép đè tệp này; hãy liên hệ người hỗ trợ."
        }
        "ERASURE_JOURNAL_UNWRITABLE" => {
            "Không ghi được nhật ký xóa dữ liệu trong thư mục dữ liệu. Hãy kiểm tra dung lượng ổ đĩa và quyền ghi rồi mở lại ứng dụng."
        }
        "ERASURE_REPLAY_FAILED" => {
            "Không áp lại được các lần xóa hay rút đồng ý đã ghi trong nhật ký, nên ứng dụng không mở dữ liệu. Chi tiết trong nhật ký."
        }
        "WEBVIEW2_MISSING" => {
            "Máy chưa có Microsoft Edge WebView2 Runtime, thành phần Windows mà ứng dụng dùng để hiển thị. Cài bản Evergreen từ trang WebView2 của Microsoft rồi mở lại ứng dụng."
        }
        "STILL_CLOSING" => {
            "Ứng dụng vẫn đang đóng lại sau lần dùng trước. Chờ một lát rồi mở lại."
        }
        "PAYLOAD_INCOMPLETE" | "RUNTIME_START_FAILED" => {
            "Bản cài thiếu tệp. Hãy cài lại ứng dụng."
        }
        _ => "Không khởi động được các dịch vụ của ứng dụng.",
    };
    format!("{reason}\n\nMã lỗi: {code}\nNhật ký: {}", logs.display())
}

#[cfg(test)]
mod tests {
    use super::{failure_text, record_warning};
    use std::path::Path;

    #[test]
    fn warnings_are_logged_as_codes_only() {
        let logs = std::env::temp_dir().join(format!("cv-shell-warning-{}", std::process::id()));
        std::fs::create_dir_all(&logs).unwrap();
        record_warning(&logs, "ERASURE_JOURNAL_REPAIRED");
        record_warning(&logs, "not a code: C:/Users/someone");
        record_warning(&logs, "");
        let text = std::fs::read_to_string(logs.join("desktop-shell.log")).unwrap();
        let _ = std::fs::remove_dir_all(&logs);
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 1);
        assert!(lines[0].ends_with(" warning ERASURE_JOURNAL_REPAIRED"));
    }

    #[test]
    fn privacy_fence_and_restore_codes_have_their_own_text() {
        let logs = Path::new("logs");
        let fallback = failure_text("SOMETHING_ELSE", logs);
        let fallback = fallback.split("\n\n").next().unwrap_or_default();
        for code in [
            "ERASURE_JOURNAL_BUSY",
            "ERASURE_JOURNAL_DAMAGED",
            "ERASURE_JOURNAL_UNWRITABLE",
            "ERASURE_REPLAY_FAILED",
            "SECRETS_REJECTED",
            "RESTORE_ROLLBACK_FAILED",
            "RESTORE_UNFINISHED",
            "BACKUP_IN_PROGRESS",
            "RESTORE_COPY_FAILED",
            "RESTORE_FAILED",
            "RESTORE_NO_ROOM",
            "RESTORE_DOCUMENTS_INCOMPLETE",
            "RESTORE_JOURNAL_NOT_SYNCED",
            "RESTORE_JOURNAL_UNAVAILABLE",
            "BACKUP_NOT_FOUND",
            "BACKUP_UNSUPPORTED_FORMAT",
            "BACKUP_DAMAGED",
            "BACKUP_NEWER_THAN_APPLICATION",
            "BACKUP_FROM_OTHER_INSTALLATION",
            "BACKUP_BUSY",
            "PRE_UPGRADE_COPY_MISSING",
            "PRE_UPGRADE_NOT_FOR_THIS_VERSION",
            "CLUSTER_VERSION_UNSUPPORTED",
        ] {
            let text = failure_text(code, logs);
            assert!(
                !text.starts_with(fallback),
                "{code} falls back to the generic text"
            );
            assert!(text.contains(&format!("Mã lỗi: {code}")));
        }
    }
}
