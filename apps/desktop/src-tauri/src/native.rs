//! The few Windows calls the shell needs that Tauri does not offer.

use std::ffi::OsStr;
use std::iter::once;
use std::os::windows::ffi::OsStrExt;
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicPtr, Ordering};
use std::time::{Duration, Instant};

use windows::core::{Interface, BSTR};
use windows::Win32::System::Com::{
    CoCreateInstance, IDispatch, IServiceProvider, CLSCTX_LOCAL_SERVER,
};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Shell::{
    IShellBrowser, IShellDispatch2, IShellFolderViewDual, IShellWindows, SID_STopLevelBrowser,
    ShellWindows, SVGIO_BACKGROUND, SWC_DESKTOP, SWFO_NEEDDISPATCH,
};
use windows_sys::core::BOOL;
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, ERROR_INSUFFICIENT_BUFFER, HANDLE, HWND,
    LPARAM, WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT,
};
use windows_sys::Win32::Storage::FileSystem::GetVolumeInformationW;
use windows_sys::Win32::System::Com;
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob, JobObjectBasicProcessIdList,
    JobObjectExtendedLimitInformation, QueryInformationJobObject, SetInformationJobObject,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Registry::{
    RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ,
};
use windows_sys::Win32::System::Threading::{
    CreateMutexW, GetCurrentProcess, GetCurrentProcessId, OpenProcess, QueryFullProcessImageNameW,
    TerminateProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    PROCESS_TERMINATE,
};
use windows_sys::Win32::UI::Shell;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, MessageBoxW,
    SetForegroundWindow, ShowWindow, IDYES, MB_DEFBUTTON2, MB_ICONERROR, MB_ICONINFORMATION,
    MB_ICONWARNING, MB_OK, MB_YESNO, SW_RESTORE,
};

use crate::runtime::STOP_WAIT;

fn wide(text: &str) -> Vec<u16> {
    OsStr::new(text).encode_wide().chain(once(0)).collect()
}

/// What a new copy of the shell does about the copy that may already run.
#[derive(Debug, PartialEq, Eq)]
pub enum Instance {
    /// This copy owns the installation for this Windows session: go on.
    Alone,
    /// Another copy runs and its window was brought forward: this copy ends.
    Shown,
    /// Another copy is still closing (no window left) and did not finish in time.
    StillClosing,
}

/// How long a new copy waits for a closing one: the time its runtime has to stop, and some
/// more for the windows and the process itself.
const CLOSING_WAIT: Duration = Duration::from_secs(STOP_WAIT.as_secs() + 30);
/// How often a waiting copy checks for the other copy's window while the mutex stays held.
const POLL_WAIT: Duration = Duration::from_millis(100);
/// How long the processes that are ended before an update may take to be gone.
const END_WAIT: Duration = Duration::from_secs(20);

enum WaitOutcome {
    Acquired,
    TimedOut,
    Failed,
}

fn wait_for_other<W>(
    total: Duration,
    step: Duration,
    mut find_window: impl FnMut() -> Option<W>,
    mut show_window: impl FnMut(W),
    mut wait_mutex: impl FnMut(Duration) -> WaitOutcome,
) -> Instance {
    if let Some(window) = find_window() {
        show_window(window);
        return Instance::Shown;
    }
    let deadline = Instant::now() + total;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Instance::StillClosing;
        }
        let slice = remaining.min(step);
        match wait_mutex(slice) {
            WaitOutcome::Acquired => return Instance::Alone,
            WaitOutcome::Failed => return Instance::StillClosing,
            WaitOutcome::TimedOut => {
                if let Some(window) = find_window() {
                    show_window(window);
                    return Instance::Shown;
                }
            }
        }
    }
}

/// The mutex is owned by the first copy until that process ends, which is after it has
/// stopped its database. A later copy brings the running window forward, or, when the first
/// copy has no window yet (still starting) or none left (closing), waits for it in short
/// steps while checking for its window and then starts normally.
pub fn single_instance(name: &str, title: &str) -> Instance {
    let name = wide(name);
    // SAFETY: a valid NUL-terminated name; the handle is deliberately kept until exit.
    let mutex = unsafe { CreateMutexW(null(), 1, name.as_ptr()) };
    if mutex.is_null() {
        return Instance::Alone;
    }
    // SAFETY: reads this thread's last error right after the call above.
    if unsafe { GetLastError() } != ERROR_ALREADY_EXISTS {
        return Instance::Alone;
    }
    wait_for_other(
        CLOSING_WAIT,
        POLL_WAIT,
        || window_of_another_process(title),
        |window| {
            // SAFETY: a window handle just returned by EnumWindows.
            unsafe {
                if IsIconic(window) != 0 {
                    ShowWindow(window, SW_RESTORE);
                }
                SetForegroundWindow(window);
            }
        },
        |slice| {
            let ms = u32::try_from(slice.as_millis()).unwrap_or(u32::MAX).max(1);
            // SAFETY: a valid mutex handle; an abandoned mutex (the other copy ended) is owned
            // too.
            match unsafe { WaitForSingleObject(mutex, ms) } {
                WAIT_OBJECT_0 | WAIT_ABANDONED => WaitOutcome::Acquired,
                WAIT_TIMEOUT => WaitOutcome::TimedOut,
                _ => WaitOutcome::Failed,
            }
        },
    )
}

fn process_image_path(process: HANDLE) -> Option<String> {
    let mut buffer = vec![0u16; 1024];
    loop {
        let mut len = u32::try_from(buffer.len()).ok()?;
        // SAFETY: `process` is a valid process handle with query permission; `buffer` holds `len`
        // UTF-16 units and `len` receives the written count (without the terminating NUL).
        let ok =
            unsafe { QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &raw mut len) };
        if ok != 0 {
            let len = usize::try_from(len).ok()?;
            return Some(String::from_utf16_lossy(&buffer[..len]).to_lowercase());
        }
        // SAFETY: reads this thread's last error right after the failed call above.
        if unsafe { GetLastError() } != ERROR_INSUFFICIENT_BUFFER || buffer.len() >= 32_768 {
            return None;
        }
        buffer.resize(buffer.len() * 2, 0);
    }
}

fn same_executable(owner: u32, expected: &str) -> bool {
    // SAFETY: the handle is checked, queried and closed here.
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, owner) };
    if process.is_null() {
        return false;
    }
    let actual = process_image_path(process);
    // SAFETY: `process` is a valid non-null handle returned by OpenProcess above.
    unsafe { CloseHandle(process) };
    actual.is_some_and(|path| path == expected)
}

struct Search {
    title: Vec<u16>,
    exe: String,
    me: u32,
    found: HWND,
}

unsafe extern "system" fn visit(window: HWND, search: LPARAM) -> BOOL {
    // SAFETY: `search` is the &mut Search passed to EnumWindows below, alive for its call.
    let search = unsafe { &mut *(search as *mut Search) };
    // SAFETY: `window` comes from EnumWindows.
    if unsafe { IsWindowVisible(window) } == 0 {
        return 1;
    }
    let mut owner = 0u32;
    // SAFETY: `window` comes from EnumWindows; `owner` is a valid out pointer.
    unsafe { GetWindowThreadProcessId(window, &raw mut owner) };
    if owner == 0 || owner == search.me {
        return 1;
    }
    let mut text = [0u16; 256];
    // SAFETY: the buffer holds 256 UTF-16 units, its length is passed.
    let length = unsafe { GetWindowTextW(window, text.as_mut_ptr(), 256) };
    let length = usize::try_from(length).unwrap_or(0);
    if text[..length] == search.title[..] && same_executable(owner, &search.exe) {
        search.found = window;
        return 0;
    }
    1
}

/// A visible window with this title owned by another process of this same executable. The
/// process asking may already have a window of its own with the same title, which must not be
/// the one brought forward, and hidden windows (such as the main window while an update closes
/// it) must never be restored.
fn window_of_another_process(title: &str) -> Option<HWND> {
    // SAFETY: `GetCurrentProcess` returns a pseudo-handle that needs no closing.
    let exe = process_image_path(unsafe { GetCurrentProcess() })?;
    let mut search = Search {
        title: OsStr::new(title).encode_wide().collect(),
        exe,
        // SAFETY: no arguments, no preconditions.
        me: unsafe { GetCurrentProcessId() },
        found: null_mut(),
    };
    // SAFETY: `visit` only accesses `search` during this call.
    unsafe { EnumWindows(Some(visit), &raw mut search as LPARAM) };
    (!search.found.is_null()).then_some(search.found)
}

/// The job of `kill_children_with_me`; null until then.
static JOB: AtomicPtr<core::ffi::c_void> = AtomicPtr::new(null_mut());

/// Sets what happens to the processes in `job` when its last handle closes.
fn limit_job(job: HANDLE, flags: JOB_OBJECT_LIMIT) -> bool {
    // SAFETY: `limits` is a plain structure that is valid zeroed, passed with its own size; a
    // handle that is not a job makes the call fail.
    unsafe {
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        limits.BasicLimitInformation.LimitFlags = flags;
        let size = u32::try_from(std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>())
            .unwrap_or(u32::MAX);
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            std::ptr::addr_of!(limits).cast(),
            size,
        ) != 0
    }
}

/// Puts this process, and so every process it starts, in a job that Windows ends when the
/// last handle to it closes: if the shell dies, PostgreSQL, the API and the models go too.
pub fn kill_children_with_me() -> bool {
    // SAFETY: plain Win32 calls on a job handle this function owns; the handle is kept
    // open for the life of the process on purpose.
    unsafe {
        let job = CreateJobObjectW(null(), null());
        if job.is_null() {
            return false;
        }
        JOB.store(job, Ordering::SeqCst);
        limit_job(job, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)
            && AssignProcessToJobObject(job, GetCurrentProcess()) != 0
    }
}

/// The processes in `job`, as many as fit: a caller that ends them asks again.
fn job_members(job: HANDLE) -> Vec<u32> {
    // JOBOBJECT_BASIC_PROCESS_ID_LIST: two u32 counts (one usize on 64-bit Windows, the second
    // is the length of the list), then the process ids as usize.
    let mut list = [0usize; 257];
    let size = u32::try_from(std::mem::size_of_val(&list)).unwrap_or(u32::MAX);
    // SAFETY: the buffer is as large as said and aligned like the structure; a list that does
    // not fit is cut, with its length set.
    unsafe {
        QueryInformationJobObject(
            job,
            JobObjectBasicProcessIdList,
            list.as_mut_ptr().cast(),
            size,
            null_mut(),
        );
    }
    let listed = (list[0] >> 32).min(list.len() - 1);
    list[1..=listed]
        .iter()
        .filter_map(|id| u32::try_from(*id).ok())
        .collect()
}

/// Ends every process in `job` but this one, and waits until they are gone.
fn end_job_members(job: HANDLE) -> bool {
    let deadline = Instant::now() + END_WAIT;
    loop {
        // SAFETY: no arguments.
        let own = unsafe { GetCurrentProcessId() };
        let others: Vec<u32> = job_members(job)
            .into_iter()
            .filter(|id| *id != own)
            .collect();
        if others.is_empty() {
            return true;
        }
        if Instant::now() > deadline {
            return false;
        }
        for id in others {
            // SAFETY: the handle is checked, used and closed here. The number may belong to a
            // new process by now, so its membership is asked again on the handle.
            unsafe {
                let process = OpenProcess(
                    PROCESS_TERMINATE | PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
                    0,
                    id,
                );
                if process.is_null() {
                    continue;
                }
                let mut member: BOOL = 0;
                if IsProcessInJob(process, job, &raw mut member) != 0 && member != 0 {
                    TerminateProcess(process, 1);
                    WaitForSingleObject(process, 1000);
                }
                CloseHandle(process);
            }
        }
        std::thread::sleep(POLL_WAIT);
    }
}

/// Ends whatever this process started and is still running, as Windows would at its end. The
/// runtime stops in order before; this is for one-shot commands and the windows' WebView2.
pub fn end_my_children() -> bool {
    end_job_members(JOB.load(Ordering::SeqCst))
}

/// Undoes `kill_children_with_me` for the installer of an update, which must run on after this
/// process. Only after `end_my_children`: anything still running would stay too.
pub fn let_children_outlive_me() -> bool {
    limit_job(JOB.load(Ordering::SeqCst), 0)
}

/// A native error box: it works before any WebView exists, and when WebView2 is missing.
pub fn error_box(caption: &str, text: &str) {
    let caption = wide(caption);
    let text = wide(text);
    // SAFETY: valid NUL-terminated strings and no owner window.
    unsafe {
        MessageBoxW(
            null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

/// A native question with Yes and No, No by default, for a step that cannot be undone. The
/// box is modal to `owner` (a window handle as a number; 0 for none). True for Yes only.
pub fn confirm_box(owner: isize, caption: &str, text: &str) -> bool {
    let caption = wide(caption);
    let text = wide(text);
    // SAFETY: valid NUL-terminated strings; `owner` is a window handle of this process or 0.
    let answer = unsafe {
        MessageBoxW(
            owner as HWND,
            text.as_ptr(),
            caption.as_ptr(),
            MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2,
        )
    };
    answer == IDYES
}

fn decode_wide_z(buffer: &[u16]) -> Option<String> {
    let end = buffer.iter().position(|&unit| unit == 0);
    let len = end.unwrap_or(buffer.len());
    if len == 0 {
        return None;
    }
    Some(String::from_utf16_lossy(&buffer[..len]))
}

fn resolve_folder_path(ok: bool, buffer: &[u16]) -> Result<String, ()> {
    if !ok {
        return Err(());
    }
    decode_wide_z(buffer).ok_or(())
}

/// A native Windows folder chooser, modal to `owner` (a window handle as a number; 0 for none).
/// Returns `Ok(Some(path))` for a chosen filesystem folder, `Ok(None)` when cancelled, and
/// `Err(())` when the chosen folder's path cannot be read (for example, longer than `MAX_PATH`).
pub(crate) fn pick_folder(owner: isize, title: &str) -> Result<Option<String>, ()> {
    let title = wide(title);
    // SAFETY: `info` is a plain Win32 structure valid zeroed, `title` stays alive across the
    // call, `owner` is a window handle of this process or 0, and any non-null PIDL returned by
    // `SHBrowseForFolderW` is resolved into a `MAX_PATH`-sized buffer and freed once via
    // `CoTaskMemFree`.
    unsafe {
        let mut info: Shell::BROWSEINFOW = std::mem::zeroed();
        info.hwndOwner = owner as HWND;
        info.lpszTitle = title.as_ptr();
        info.ulFlags = Shell::BIF_RETURNONLYFSDIRS | Shell::BIF_NEWDIALOGSTYLE;
        let pidl = Shell::SHBrowseForFolderW(&raw mut info);
        if pidl.is_null() {
            return Ok(None);
        }
        let mut path = [0u16; 1024];
        let ok = Shell::SHGetPathFromIDListW(pidl, path.as_mut_ptr()) != 0;
        Com::CoTaskMemFree(pidl.cast());
        resolve_folder_path(ok, &path).map(Some)
    }
}

struct ComApartment(bool);

impl Drop for ComApartment {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: balances the successful `CoInitializeEx` call on this thread.
            unsafe { Com::CoUninitialize() };
        }
    }
}

/// Opens a web URL in the user's default browser, started by Windows Explorer. A browser this
/// process started itself would join its job, and Windows would close it with the app.
pub(crate) fn open_in_browser(url: &str) -> bool {
    // SAFETY: no pointers but the reserved null one; balanced by `ComApartment`.
    let hr = unsafe { Com::CoInitializeEx(null(), Com::COINIT_APARTMENTTHREADED as u32) };
    let _com = ComApartment(hr >= 0);
    explorer_open(url).is_ok()
}

/// The desktop's own `ShellExecute`, reached through its window in the running Explorer.
fn explorer_open(url: &str) -> windows::core::Result<()> {
    let mut desktop = 0;
    // SAFETY: COM is initialized on this thread; `desktop` outlives the call that fills it.
    unsafe {
        let windows: IShellWindows = CoCreateInstance(&ShellWindows, None, CLSCTX_LOCAL_SERVER)?;
        let browser: IShellBrowser = windows
            .FindWindowSW(
                &VARIANT::default(),
                &VARIANT::default(),
                SWC_DESKTOP,
                &raw mut desktop,
                SWFO_NEEDDISPATCH,
            )?
            .cast::<IServiceProvider>()?
            .QueryService(&SID_STopLevelBrowser)?;
        let view: IShellFolderViewDual = browser
            .QueryActiveShellView()?
            .GetItemObject::<IDispatch>(SVGIO_BACKGROUND)?
            .cast()?;
        let none = VARIANT::default();
        view.Application()?.cast::<IShellDispatch2>()?.ShellExecute(
            &BSTR::from(url),
            &none,
            &none,
            &none,
            &none,
        )
    }
}

/// A native information box, modal to `owner` (a window handle as a number; 0 for none).
pub fn info_box(owner: isize, caption: &str, text: &str) {
    let caption = wide(caption);
    let text = wide(text);
    // SAFETY: valid NUL-terminated strings; `owner` is a window handle of this process or 0.
    unsafe {
        MessageBoxW(
            owner as HWND,
            text.as_ptr(),
            caption.as_ptr(),
            MB_OK | MB_ICONINFORMATION,
        );
    }
}

/// The serial number of the volume at a drive or share root (`E:\`, `\\server\share\`),
/// given when it was formatted: it tells two USB sticks that take the same letter apart.
pub fn volume_serial(root: &str) -> Option<u32> {
    let root = wide(root);
    let mut serial = 0u32;
    // SAFETY: a NUL-terminated root; `serial` is a valid out pointer and every other one is
    // null, which the call takes as not asked for.
    let told = unsafe {
        GetVolumeInformationW(
            root.as_ptr(),
            null_mut(),
            0,
            &raw mut serial,
            null_mut(),
            null_mut(),
            null_mut(),
            0,
        )
    };
    (told != 0).then_some(serial)
}

/// Whether the WebView2 runtime is installed, for the machine or for this user, as
/// Microsoft's distribution guide says to check: a `pv` value other than 0.0.0.0 under the
/// runtime's client key. Windows 11 ships it; the installer does not carry it.
pub fn webview2_installed() -> bool {
    const CLIENT: &str = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    let places = [
        (
            HKEY_LOCAL_MACHINE,
            format!(r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{CLIENT}"),
        ),
        (
            HKEY_LOCAL_MACHINE,
            format!(r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{CLIENT}"),
        ),
        (
            HKEY_CURRENT_USER,
            format!(r"Software\Microsoft\EdgeUpdate\Clients\{CLIENT}"),
        ),
    ];
    let value = wide("pv");
    places.iter().any(|(root, key)| {
        let key = wide(key);
        let mut buffer = [0u16; 64];
        let mut size = u32::try_from(std::mem::size_of_val(&buffer)).unwrap_or(0);
        // SAFETY: NUL-terminated key and value names; the buffer and its byte size match.
        let status = unsafe {
            RegGetValueW(
                *root,
                key.as_ptr(),
                value.as_ptr(),
                RRF_RT_REG_SZ,
                null_mut(),
                buffer.as_mut_ptr().cast(),
                &raw mut size,
            )
        };
        if status != 0 {
            return false;
        }
        let text = String::from_utf16_lossy(&buffer);
        let version = text.trim_end_matches('\0');
        !version.is_empty() && version != "0.0.0.0"
    })
}

#[cfg(test)]
mod tests {
    use super::{
        end_job_members, job_members, wait_for_other, window_of_another_process, Instance,
        WaitOutcome,
    };
    use std::cell::Cell;
    use std::fs;
    use std::io::{BufRead, BufReader, Write};
    use std::os::windows::io::AsRawHandle;
    use std::path::{Path, PathBuf};
    use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
    use std::ptr::{null, null_mut};
    use std::time::{Duration, Instant};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, FindWindowW, SW_SHOW, WS_OVERLAPPEDWINDOW,
    };

    #[test]
    fn every_member_of_a_job_is_ended_and_waited_for() {
        // SAFETY: a job of this test's own, closed with the test process.
        let job = unsafe { super::CreateJobObjectW(null(), null()) };
        let mut children: Vec<_> = (0..2)
            .map(|_| {
                let child = Command::new("ping")
                    .args(["-n", "60", "127.0.0.1"])
                    .stdout(Stdio::null())
                    .spawn()
                    .unwrap();
                // SAFETY: the child's handle is open for as long as `child` lives.
                let joined =
                    unsafe { super::AssignProcessToJobObject(job, child.as_raw_handle().cast()) };
                assert_ne!(joined, 0);
                child
            })
            .collect();
        let mut expected: Vec<u32> = children.iter().map(std::process::Child::id).collect();
        let mut members = job_members(job);
        expected.sort_unstable();
        members.sort_unstable();
        assert_eq!(members, expected);
        assert!(end_job_members(job));
        for child in &mut children {
            assert!(child.try_wait().unwrap().is_some());
        }
        assert!(job_members(job).is_empty());
    }

    #[test]
    fn shows_another_copy_whose_window_appears_while_waiting() {
        let started = Instant::now();
        let ticks = Cell::new(0u32);
        let mut waits = Vec::new();
        let mut shown = None;
        let result = wait_for_other(
            Duration::from_secs(60),
            Duration::from_millis(10),
            || (ticks.get() >= 3).then_some(42usize),
            |window| shown = Some(window),
            |slice| {
                ticks.set(ticks.get() + 1);
                waits.push(slice);
                WaitOutcome::TimedOut
            },
        );
        assert_eq!(result, Instance::Shown);
        assert_eq!(shown, Some(42));
        assert_eq!(waits, [Duration::from_millis(10); 3]);
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn starts_alone_when_the_other_copy_releases_the_mutex() {
        let mut ticks = 0u32;
        let mut shown: Option<usize> = None;
        let result = wait_for_other(
            Duration::from_secs(60),
            Duration::from_millis(10),
            || None,
            |window| shown = Some(window),
            |_| {
                ticks += 1;
                if ticks >= 3 {
                    WaitOutcome::Acquired
                } else {
                    WaitOutcome::TimedOut
                }
            },
        );
        assert_eq!(result, Instance::Alone);
        assert!(shown.is_none());
        assert_eq!(ticks, 3);
    }

    #[test]
    fn reports_still_closing_when_deadline_expires_or_wait_fails() {
        let mut ticks = 0u32;
        let mut shown: Option<usize> = None;
        let timed_out = wait_for_other(
            Duration::from_millis(30),
            Duration::from_millis(10),
            || None,
            |window| shown = Some(window),
            |slice| {
                ticks += 1;
                std::thread::sleep(slice);
                WaitOutcome::TimedOut
            },
        );
        assert_eq!(timed_out, Instance::StillClosing);
        assert!(shown.is_none());
        assert!(ticks >= 1);

        let failed = wait_for_other(
            Duration::from_secs(60),
            Duration::from_millis(10),
            || None::<usize>,
            |_| {},
            |_| WaitOutcome::Failed,
        );
        assert_eq!(failed, Instance::StillClosing);
    }

    #[test]
    fn decode_wide_z_stops_at_first_nul_and_rejects_empty() {
        assert_eq!(super::decode_wide_z(&[]), None);
        assert_eq!(super::decode_wide_z(&[0, 65]), None);
        let mut buf = super::wide(r"E:\Sao lưu CV Manager");
        buf.extend_from_slice(&[65, 66, 0]);
        assert_eq!(
            super::decode_wide_z(&buf),
            Some(r"E:\Sao lưu CV Manager".to_string())
        );
    }

    #[test]
    fn resolve_folder_path_separates_failure_from_valid_paths() {
        let valid = super::wide(r"E:\Sao lưu CV Manager");
        assert_eq!(
            super::resolve_folder_path(true, &valid),
            Ok(r"E:\Sao lưu CV Manager".to_string())
        );
        assert_eq!(super::resolve_folder_path(false, &valid), Err(()));
        assert_eq!(super::resolve_folder_path(false, &[0; 4]), Err(()));
        assert_eq!(super::resolve_folder_path(true, &[0; 4]), Err(()));
    }

    const WINDOW_HELPER_ENV: &str = "CV_TEST_SINGLE_INSTANCE_WINDOW_TITLE";
    const WINDOW_HELPER_TEST: &str =
        "native::tests::window_of_another_process_checks_visibility_and_executable";

    struct WindowChild {
        child: Child,
        stdin: Option<ChildStdin>,
        stdout: BufReader<ChildStdout>,
        temp_exe: Option<PathBuf>,
    }

    impl WindowChild {
        fn spawn(exe: PathBuf, title: &str, remove_exe: bool) -> Self {
            let mut command = Command::new(&exe);
            command
                .args(["--exact", WINDOW_HELPER_TEST, "--nocapture"])
                .env(WINDOW_HELPER_ENV, title)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null());
            let current = std::env::current_exe().ok();
            if let Some(dir) = current.as_deref().and_then(Path::parent) {
                let mut path = dir.as_os_str().to_os_string();
                if let Some(existing) = std::env::var_os("PATH") {
                    path.push(";");
                    path.push(existing);
                }
                command.env("PATH", path);
            }
            let mut child = command.spawn().unwrap();
            let stdin = child.stdin.take();
            let stdout = BufReader::new(child.stdout.take().unwrap());
            let temp_exe = remove_exe.then_some(exe);
            let mut helper = Self {
                child,
                stdin,
                stdout,
                temp_exe,
            };
            helper.wait_for("HIDDEN");
            helper
        }

        fn wait_for(&mut self, marker: &str) {
            let mut line = String::new();
            loop {
                line.clear();
                let read = self.stdout.read_line(&mut line).unwrap();
                assert!(read > 0, "window helper exited before {marker}");
                if line.trim() == marker {
                    return;
                }
            }
        }

        fn show(&mut self) {
            let stdin = self.stdin.as_mut().unwrap();
            writeln!(stdin, "show").unwrap();
            stdin.flush().unwrap();
            self.wait_for("SHOWN");
        }
    }

    impl Drop for WindowChild {
        fn drop(&mut self) {
            if let Some(mut stdin) = self.stdin.take() {
                let _ = writeln!(stdin, "quit");
                let _ = stdin.flush();
            }
            let _ = self.child.kill();
            let _ = self.child.wait();
            if let Some(path) = self.temp_exe.take() {
                let _ = fs::remove_file(path);
            }
        }
    }

    fn run_window_helper(title: &str) {
        let class = super::wide("STATIC");
        let caption = super::wide(title);
        // SAFETY: built-in "STATIC" class, valid NUL-terminated strings, top-level window with
        // WS_CAPTION and without WS_VISIBLE.
        let hwnd = unsafe {
            CreateWindowExW(
                0,
                class.as_ptr(),
                caption.as_ptr(),
                WS_OVERLAPPEDWINDOW,
                0,
                0,
                100,
                100,
                null_mut(),
                null_mut(),
                null_mut(),
                null(),
            )
        };
        assert!(!hwnd.is_null());
        let mut stdout = std::io::stdout().lock();
        writeln!(stdout, "HIDDEN").unwrap();
        stdout.flush().unwrap();
        let stdin = std::io::stdin().lock();
        for line in stdin.lines().map_while(Result::ok) {
            match line.trim() {
                "show" => {
                    // SAFETY: `hwnd` was created on this thread above; calling ShowWindow twice
                    // ensures SW_SHOW takes effect even if STARTUPINFO hid the first call.
                    unsafe {
                        super::ShowWindow(hwnd, SW_SHOW);
                        super::ShowWindow(hwnd, SW_SHOW);
                    }
                    writeln!(stdout, "SHOWN").unwrap();
                    stdout.flush().unwrap();
                }
                "quit" => break,
                _ => {}
            }
        }
        // SAFETY: `hwnd` belongs to this thread and is destroyed once.
        unsafe {
            DestroyWindow(hwnd);
        }
    }

    #[test]
    fn window_of_another_process_checks_visibility_and_executable() {
        if let Ok(title) = std::env::var(WINDOW_HELPER_ENV) {
            run_window_helper(&title);
            return;
        }
        let pid = std::process::id();
        let current = std::env::current_exe().unwrap();

        // (a) A visible window of another executable with the same title is ignored.
        let foreign_title = format!("cv-single-instance-foreign-{pid}");
        let foreign_exe = std::env::temp_dir().join(format!("cv-other-exe-{pid}.exe"));
        fs::copy(&current, &foreign_exe).unwrap();
        let mut foreign = WindowChild::spawn(foreign_exe, &foreign_title, true);
        foreign.show();
        // SAFETY: valid NUL-terminated title.
        let foreign_hwnd = unsafe { FindWindowW(null(), super::wide(&foreign_title).as_ptr()) };
        assert!(!foreign_hwnd.is_null());
        // SAFETY: `foreign_hwnd` was just found by FindWindowW.
        assert_ne!(unsafe { super::IsWindowVisible(foreign_hwnd) }, 0);
        assert!(window_of_another_process(&foreign_title).is_none());
        drop(foreign);

        // (b) A hidden window of this same executable is ignored until it is shown.
        let same_title = format!("cv-single-instance-same-{pid}");
        let mut same = WindowChild::spawn(current, &same_title, false);
        // SAFETY: valid NUL-terminated title.
        let same_hwnd = unsafe { FindWindowW(null(), super::wide(&same_title).as_ptr()) };
        assert!(!same_hwnd.is_null());
        // SAFETY: `same_hwnd` was just found by FindWindowW.
        assert_eq!(unsafe { super::IsWindowVisible(same_hwnd) }, 0);
        assert!(window_of_another_process(&same_title).is_none());
        same.show();
        assert_eq!(window_of_another_process(&same_title), Some(same_hwnd));
    }
}
