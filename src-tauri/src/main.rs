#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // When MemGUI 1.x (Electron) installs this AppImage while closing, it runs it
    // with this variable and waits for it to exit.
    if std::env::var_os("APPIMAGE_EXIT_AFTER_INSTALL").is_some() {
        return;
    }
    memgui_lib::run();
}
