//! Binary entry point for the Chemistry Draw desktop app.
//!
//! Keeps almost nothing here: it only sets the Windows subsystem attribute for
//! release builds and delegates to [`chemistry_draw_lib::run`], which owns the
//! Tauri builder, plugins, state and sidecar lifecycle.

// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Launches the desktop application by calling the library's [`run`] entry
/// point.
///
/// [`run`]: chemistry_draw_lib::run
fn main() {
    chemistry_draw_lib::run()
}
