#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

fn main() {
    // Phase 02 shell only: no native HTTP, service bootstrap, login or filesystem authority.
    tauri::Builder::default()
        .setup(|app| {
            let window = app
                .get_webview_window("main")
                .ok_or("SHELL_WINDOW_MISSING")?;

            // Debug-only inspection fixture uses the required Phase 02 acceptance viewport.
            #[cfg(debug_assertions)]
            if std::env::args().any(|arg| arg == "--inspection-small-window") {
                window.set_size(tauri::LogicalSize::new(1024.0, 768.0))?;
            }

            // Synchronize WebView2 with the actual client area before the first
            // visible frame. Its normal resize handler takes over after startup.
            #[cfg(target_os = "windows")]
            window.as_ref().set_bounds(tauri::Rect {
                position: tauri::PhysicalPosition::new(0, 0).into(),
                size: window.inner_size()?.into(),
            })?;

            window.show()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("SHELL_START_FAILED");
}
