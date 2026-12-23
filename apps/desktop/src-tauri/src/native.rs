//! The few Windows calls the shell needs that Tauri does not offer.

use std::ffi::OsStr;
use std::iter::once;
use std::os::windows::ffi::OsStrExt;
use std::ptr::{null, null_mut};

use windows_sys::core::BOOL;
use windows_sys::Win32::Foundation::{
    GetLastError, ERROR_ALREADY_EXISTS, HWND, LPARAM, WAIT_ABANDONED, WAIT_OBJECT_0,
};
use windows_sys::Win32::Storage::FileSystem::GetVolumeInformationW;
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Registry::{
    RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ,
};
use windows_sys::Win32::System::Threading::{
    CreateMutexW, GetCurrentProcess, GetCurrentProcessId, WaitForSingleObject,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowTextW, GetWindowThreadProcessId, MessageBoxW, SetForegroundWindow,
    ShowWindow, IDYES, MB_DEFBUTTON2, MB_ICONERROR, MB_ICONINFORMATION, MB_ICONWARNING, MB_OK,
    MB_YESNO, SW_RESTORE,
};

use crate::runtime::STOP_WAIT;

fn wide(text: &str) -> Vec<u16> {
    OsStr::new(text).encode_wide().chain(once(0)).collect()
}

/// What a new copy of the shell does about the copy that may already run.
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
const CLOSING_WAIT_MS: u32 = STOP_WAIT.as_millis() as u32 + 30_000;

/// The mutex is owned by the first copy until that process ends, which is after it has
/// stopped its database. A later copy brings the running window forward, or, when the first
/// copy has no window left because it is closing, waits for it and then starts normally.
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
    if let Some(window) = window_of_another_process(title) {
        // SAFETY: a window handle just returned by EnumWindows.
        unsafe {
            ShowWindow(window, SW_RESTORE);
            SetForegroundWindow(window);
        }
        return Instance::Shown;
    }
    // SAFETY: a valid mutex handle; an abandoned mutex (the other copy ended) is owned too.
    match unsafe { WaitForSingleObject(mutex, CLOSING_WAIT_MS) } {
        WAIT_OBJECT_0 | WAIT_ABANDONED => Instance::Alone,
        _ => Instance::StillClosing,
    }
}

struct Search {
    title: Vec<u16>,
    me: u32,
    found: HWND,
}

unsafe extern "system" fn visit(window: HWND, search: LPARAM) -> BOOL {
    // SAFETY: `search` is the &mut Search passed to EnumWindows below, alive for its call.
    let search = unsafe { &mut *(search as *mut Search) };
    let mut owner = 0u32;
    // SAFETY: `window` comes from EnumWindows; `owner` is a valid out pointer.
    unsafe { GetWindowThreadProcessId(window, &raw mut owner) };
    if owner == search.me {
        return 1;
    }
    let mut text = [0u16; 256];
    // SAFETY: the buffer holds 256 UTF-16 units, its length is passed.
    let length = unsafe { GetWindowTextW(window, text.as_mut_ptr(), 256) };
    let length = usize::try_from(length).unwrap_or(0);
    if text[..length] == search.title[..] {
        search.found = window;
        return 0;
    }
    1
}

/// A window with this title owned by another process. The process asking may already have
/// a window of its own with the same title, which must not be the one brought forward.
fn window_of_another_process(title: &str) -> Option<HWND> {
    let mut search = Search {
        title: OsStr::new(title).encode_wide().collect(),
        // SAFETY: no arguments, no preconditions.
        me: unsafe { GetCurrentProcessId() },
        found: null_mut(),
    };
    // SAFETY: `visit` only reads `search` during this call.
    unsafe { EnumWindows(Some(visit), &raw mut search as LPARAM) };
    (!search.found.is_null()).then_some(search.found)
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
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let size = u32::try_from(std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>())
            .unwrap_or(u32::MAX);
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            std::ptr::addr_of!(limits).cast(),
            size,
        ) != 0
            && AssignProcessToJobObject(job, GetCurrentProcess()) != 0
    }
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
