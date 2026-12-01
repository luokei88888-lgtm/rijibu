mod autostart;
mod commands;
mod crypto;
mod error;
mod export;
mod location;
mod lunar;
mod sanitize;
mod vault;
mod weather;
mod winpriv;

use tauri::{Manager, RunEvent};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

use commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(AppState::default())
        .setup(|app| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_title("日记簿");
                let _ = w.show();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::boot_state,
            commands::get_default_data_dir,
            commands::check_folder,
            commands::pick_folder,
            commands::pick_open_file,
            commands::pick_attach_files,
            commands::pick_save_file,
            commands::setup_diary,
            commands::unlock_diary,
            commands::open_existing,
            commands::save_entry,
            commands::save_draft,
            commands::add_attachment,
            commands::add_attachment_from_path,
            commands::get_attachment,
            commands::open_attachment,
            commands::remove_attachment,
            commands::update_settings,
            commands::change_password,
            commands::backup_diary,
            commands::inspect_backup,
            commands::prepare_restore,
            commands::apply_restore,
            commands::export_diary,
            commands::data_location,
            commands::change_data_location,
            commands::change_data_location_to,
            commands::open_data_folder,
            commands::relink_folder,
            commands::today,
            commands::runtime_info,
            commands::write_scheduled_backup,
        ])
        .build(tauri::generate_context!())
        .expect("error while building 日记簿")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                let _ = app.save_window_state(StateFlags::all());
                if let Some(state) = app.try_state::<AppState>() {
                    commands::cleanup_temps(&state);
                }
            }
        });
}
