//! The few Windows calls the shell needs that Tauri does not offer.

use std::ffi::OsStr;
use std::iter::once;
use std::os::windows::ffi::OsStrExt;
use std::ptr::{null, null_mut};

use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Threading::{CreateMutexW, GetCurrentProcess};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    FindWindowW, MessageBoxW, SetForegroundWindow, ShowWindow, MB_ICONERROR, MB_OK, SW_RESTORE,
};

fn wide(text: &str) -> Vec<u16> {
    OsStr::new(text).encode_wide().chain(once(0)).collect()
}

/// True when another copy of the shell already runs for this Windows session; that copy's
/// window is brought to the front. The mutex lives as long as this process.
pub fn another_instance(name: &str, title: &str) -> bool {
    let name = wide(name);
    // SAFETY: a valid NUL-terminated name; the handle is deliberately kept until exit.
    let mutex = unsafe { CreateMutexW(null(), 0, name.as_ptr()) };
    // SAFETY: reads this thread's last error right after the call above.
    let exists = mutex.is_null() || unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
    if exists {
        let title = wide(title);
        // SAFETY: valid NUL-terminated title; a null window handle is checked before use.
        unsafe {
            let window = FindWindowW(null(), title.as_ptr());
            if !window.is_null() {
                ShowWindow(window, SW_RESTORE);
                SetForegroundWindow(window);
            }
        }
    }
    exists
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
