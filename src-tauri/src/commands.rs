use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_opener::OpenerExt;

use crate::crypto::KdfParams;
use crate::error::{AppError, AppResult};
use crate::sanitize::sanitize_html;
use crate::export::{default_export_name, export_kind};
use crate::autostart::{apply_auto_start, is_dev_build};
use crate::location::{
    cloud_warning, default_backup_dir, default_data_dir, resolve_startup, save_data_dir, Startup,
};
use crate::vault::{
    copy_data_dir, extract_backup, folder_has_vault, looks_like_backup, now_iso,
    prepare_incoming_attachment, read_user_file, strip_tags, today_key, verify_copy,
    AttachmentMeta, Entry, OpenVault, Settings,
};
use crate::winpriv::set_locked_preview;

pub struct AppState {
    pub inner: Mutex<Inner>,
    pub fail: Mutex<FailState>,
    pub temps: Mutex<Vec<PathBuf>>,
}

pub struct Inner {
    pub app_data: Option<PathBuf>,
    pub data_dir: Option<PathBuf>,
    pub vault: Option<OpenVault>,
}

pub struct FailState {
    count: u32,
    last: Option<Instant>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            inner: Mutex::new(Inner {
                app_data: None,
                data_dir: None,
                vault: None,
            }),
            fail: Mutex::new(FailState {
                count: 0,
                last: None,
            }),
            temps: Mutex::new(Vec::new()),
        }
    }
}

impl AppState {
    fn lock_inner(&self) -> AppResult<std::sync::MutexGuard<'_, Inner>> {
        self.inner
            .lock()
            .map_err(|_| AppError::msg("程序忙，请再试一次。"))
    }
}

fn apply_fail_delay(state: &AppState) {
    let mut fail = state.fail.lock().unwrap();
    if fail.count >= 3 {
        let extra = (fail.count - 2).min(5);
        let wait = Duration::from_millis(400 * extra as u64);
        // Don't hold for too long — cap ~2s.
        std::thread::sleep(wait);
    }
    fail.count = fail.count.saturating_add(1);
    fail.last = Some(Instant::now());
}

fn reset_fail(state: &AppState) {
    if let Ok(mut fail) = state.fail.lock() {
        fail.count = 0;
        fail.last = None;
    }
}

fn hwnd_of(app: &AppHandle) -> Option<isize> {
    let w = app.get_webview_window("main")?;
    let hwnd = w.hwnd().ok()?;
    // Tauri's HWND newtype layout is a pointer-sized handle.
    Some(unsafe { std::mem::transmute_copy::<_, isize>(&hwnd) })
}

fn set_lock_preview(app: &AppHandle, locked: bool) {
    if let Some(hwnd) = hwnd_of(app) {
        set_locked_preview(hwnd, locked);
    }
}

pub fn cleanup_temps(state: &AppState) {
    if let Ok(mut list) = state.temps.lock() {
        for p in list.drain(..) {
            let _ = fs::remove_file(&p);
            if let Some(dir) = p.parent() {
                if dir
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("rijibu-open-") || n.starts_with("rijibu-restore-"))
                {
                    let _ = fs::remove_dir_all(dir);
                }
            }
        }
    }
    sweep_rijibu_temps();
}

/// Throw-away copies used to open attachments with another program live only
/// under the system temp folder, never in the diary data folder.
pub fn sweep_rijibu_temps() {
    let Ok(rd) = fs::read_dir(std::env::temp_dir()) else {
        return;
    };
    for entry in rd.flatten() {
        let path = entry.path();
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if name.starts_with("rijibu-open-") || name.starts_with("rijibu-restore-") {
            if path.is_dir() {
                let _ = fs::remove_dir_all(&path);
            } else {
                let _ = fs::remove_file(&path);
            }
        }
    }
}

fn assert_temp_open_path(path: &Path, data_dir: &Path) -> AppResult<()> {
    let tmp = std::env::temp_dir();
    let in_tmp = path.starts_with(&tmp);
    let in_data = path.starts_with(data_dir);
    if !in_tmp || in_data {
        return Err(AppError::msg("无法安全地打开这份附件。"));
    }
    Ok(())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootInfo {
    pub status: String, // setup | locked | missing
    pub data_dir: Option<String>,
    pub appearance: Settings,
    pub cloud_warning: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub data_dir: String,
    pub today: String,
    pub settings: Settings,
    pub entries: HashMap<String, Entry>,
}

fn session_of(vault: &OpenVault) -> SessionInfo {
    let _ = apply_auto_start(vault.payload.settings.auto_start);
    SessionInfo {
        data_dir: vault.dir.to_string_lossy().to_string(),
        today: today_key(),
        settings: vault.payload.settings.clone(),
        entries: vault.payload.entries.clone(),
    }
}

fn require_vault(inner: &mut Inner) -> AppResult<&mut OpenVault> {
    inner.vault.as_mut().ok_or(AppError::Locked)
}

#[tauri::command]
pub fn boot_state(app: AppHandle, state: State<AppState>) -> AppResult<BootInfo> {
    sweep_rijibu_temps();
    set_lock_preview(&app, true);
    let mut inner = state.lock_inner()?;
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|_| AppError::msg("找不到程序自己的设置位置。"))?;
    fs::create_dir_all(&app_data)?;
    inner.app_data = Some(app_data.clone());
    match resolve_startup(&app_data) {
        Startup::Setup => {
            let default = default_data_dir().ok();
            Ok(BootInfo {
                status: "setup".into(),
                data_dir: default.as_ref().map(|p| p.to_string_lossy().to_string()),
                appearance: Settings::default(),
                cloud_warning: default.as_ref().and_then(|p| cloud_warning(p)),
            })
        }
        Startup::Locked(dir) => {
            inner.data_dir = Some(dir.clone());
            Ok(BootInfo {
                status: "locked".into(),
                data_dir: Some(dir.to_string_lossy().to_string()),
                appearance: crate::vault::read_appearance(&dir),
                cloud_warning: cloud_warning(&dir),
            })
        }
        Startup::Missing(dir) => {
            inner.data_dir = Some(dir.clone());
            Ok(BootInfo {
                status: "missing".into(),
                data_dir: Some(dir.to_string_lossy().to_string()),
                appearance: Settings::default(),
                cloud_warning: None,
            })
        }
    }
}

#[tauri::command]
pub fn get_default_data_dir() -> AppResult<String> {
    Ok(default_data_dir()?.to_string_lossy().to_string())
}

#[tauri::command]
pub fn check_folder(path: String) -> AppResult<FolderInfo> {
    let p = PathBuf::from(&path);
    Ok(FolderInfo {
        path,
        exists: p.exists(),
        has_vault: folder_has_vault(&p),
        cloud_warning: cloud_warning(&p),
    })
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    pub path: String,
    pub exists: bool,
    pub has_vault: bool,
    pub cloud_warning: Option<String>,
}

#[tauri::command]
pub fn pick_folder(app: AppHandle, title: Option<String>) -> AppResult<Option<String>> {
    let picked = app
        .dialog()
        .file()
        .set_title(title.as_deref().unwrap_or("选择文件夹"))
        .blocking_pick_folder();
    Ok(picked.map(|p| match p {
        FilePath::Path(path) => path.to_string_lossy().to_string(),
        FilePath::Url(url) => url.to_string(),
    }))
}

#[tauri::command]
pub fn pick_open_file(app: AppHandle, title: Option<String>) -> AppResult<Option<String>> {
    let picked = app
        .dialog()
        .file()
        .set_title(title.as_deref().unwrap_or("选择备份"))
        .add_filter("日记簿备份", &["rijibu", "zip"])
        .blocking_pick_file();
    Ok(picked.map(|p| match p {
        FilePath::Path(path) => path.to_string_lossy().to_string(),
        FilePath::Url(url) => url.to_string(),
    }))
}

fn file_path_to_string(p: FilePath) -> String {
    match p {
        FilePath::Path(path) => path.to_string_lossy().to_string(),
        FilePath::Url(url) => url.to_string(),
    }
}

#[tauri::command]
pub fn pick_attach_files(app: AppHandle) -> AppResult<Option<Vec<String>>> {
    let picked = app
        .dialog()
        .file()
        .set_title("附加照片或文件")
        .blocking_pick_files();
    Ok(picked.map(|list| list.into_iter().map(file_path_to_string).collect()))
}

#[tauri::command]
pub fn pick_save_file(
    app: AppHandle,
    title: String,
    default_name: String,
    ext: String,
    filter_name: String,
) -> AppResult<Option<String>> {
    let picked = app
        .dialog()
        .file()
        .set_title(&title)
        .set_file_name(&default_name)
        .add_filter(&filter_name, &[&ext])
        .blocking_save_file();
    Ok(picked.map(|p| match p {
        FilePath::Path(path) => path.to_string_lossy().to_string(),
        FilePath::Url(url) => url.to_string(),
    }))
}

fn remember_dir(inner: &Inner, dir: &Path) -> AppResult<()> {
    let app_data = inner
        .app_data
        .as_ref()
        .ok_or_else(|| AppError::msg("程序还没有准备好。"))?;
    save_data_dir(app_data, dir)
}

#[tauri::command]
pub fn setup_diary(
    app: AppHandle,
    state: State<AppState>,
    password: String,
    data_dir: String,
) -> AppResult<SessionInfo> {
    if password.chars().count() < 4 {
        return Err(AppError::msg(
            "请至少设定 4 个字符，并请选一个你不会忘掉的密码。",
        ));
    }
    let dir = PathBuf::from(data_dir.trim());
    if dir.as_os_str().is_empty() {
        return Err(AppError::msg("请选择日记存放的位置。"));
    }
    fs::create_dir_all(&dir)?;
    let vault = OpenVault::create(&dir, &password, KdfParams::default())?;
    let info = session_of(&vault);
    {
        let mut inner = state.lock_inner()?;
        remember_dir(&inner, &dir)?;
        inner.data_dir = Some(dir);
        inner.vault = Some(vault);
    }
    reset_fail(&state);
    set_lock_preview(&app, false);
    Ok(info)
}

fn unlock_at(app: &AppHandle, state: &AppState, dir: &Path, password: &str) -> AppResult<SessionInfo> {
    match OpenVault::open(dir, password) {
        Ok(vault) => {
            reset_fail(state);
            let info = session_of(&vault);
            let mut inner = state.lock_inner()?;
            remember_dir(&inner, dir)?;
            inner.data_dir = Some(dir.to_path_buf());
            inner.vault = Some(vault);
            drop(inner);
            set_lock_preview(app, false);
            Ok(info)
        }
        Err(AppError::WrongPassword) => {
            apply_fail_delay(state);
            Err(AppError::WrongPassword)
        }
        Err(other) => Err(other),
    }
}

#[tauri::command]
pub fn unlock_diary(app: AppHandle, state: State<AppState>, password: String) -> AppResult<SessionInfo> {
    let dir = {
        let inner = state.lock_inner()?;
        inner
            .data_dir
            .clone()
            .ok_or(AppError::VaultMissing)?
    };
    unlock_at(&app, &state, &dir, &password)
}

#[tauri::command]
pub fn open_existing(
    app: AppHandle,
    state: State<AppState>,
    data_dir: String,
    password: String,
) -> AppResult<SessionInfo> {
    let dir = PathBuf::from(data_dir.trim());
    if !folder_has_vault(&dir) {
        return Err(AppError::VaultMissing);
    }
    unlock_at(&app, &state, &dir, &password)
}

#[tauri::command]
pub fn save_entry(
    state: State<AppState>,
    date: String,
    title: String,
    html: String,
    weather: Option<String>,
) -> AppResult<Entry> {
    if date > today_key() {
        return Err(AppError::msg("还没到这一天，不能提前写。"));
    }
    let mut inner = state.lock_inner()?;
    let vault = require_vault(&mut inner)?;
    let existing = vault.payload.entries.get(&date).cloned();
    let mut entry = existing.unwrap_or_else(|| Entry::new(&date));
    entry.title = title;
    entry.html = sanitize_html(&html);
    entry.weather = weather.unwrap_or_default();
    vault.upsert_entry(entry.clone())?;
    Ok(vault
        .payload
        .entries
        .get(&date)
        .cloned()
        .unwrap_or_else(|| Entry::new(&date)))
}

#[tauri::command]
pub fn save_draft(
    state: State<AppState>,
    date: String,
    title: String,
    html: String,
    weather: Option<String>,
) -> AppResult<()> {
    let inner = state.lock_inner()?;
    let vault = inner.vault.as_ref().ok_or(AppError::Locked)?;
    vault.save_draft(
        &date,
        &title,
        &sanitize_html(&html),
        weather.as_deref().unwrap_or(""),
    )
}

fn attach_prepared(
    vault: &mut OpenVault,
    date: &str,
    name: String,
    mime: String,
    data: Vec<u8>,
) -> AppResult<AttachmentAdd> {
    let strip = vault.payload.settings.strip_photo_location;
    let (bytes, mime, ext, kind) = prepare_incoming_attachment(&name, &mime, data, strip)?;
    let mut name = name;
    if !ext.is_empty() && kind == "image" {
        if let Some((stem, _)) = name.rsplit_once('.') {
            name = format!("{stem}{ext}");
        } else {
            name = format!("{name}{ext}");
        }
    }
    let meta = vault.attach(date, &name, &mime, &bytes, kind)?;
    let preview = if kind == "image" { Some(bytes) } else { None };
    Ok(AttachmentAdd { meta, preview })
}

#[tauri::command]
pub fn add_attachment(
    state: State<AppState>,
    date: String,
    name: String,
    mime: String,
    data: Vec<u8>,
) -> AppResult<AttachmentAdd> {
    if date > today_key() {
        return Err(AppError::msg("还没到这一天，不能提前写。"));
    }
    let mut inner = state.lock_inner()?;
    let vault = require_vault(&mut inner)?;
    attach_prepared(vault, &date, name, mime, data)
}

#[tauri::command]
pub fn add_attachment_from_path(
    state: State<AppState>,
    date: String,
    path: String,
) -> AppResult<AttachmentAdd> {
    if date > today_key() {
        return Err(AppError::msg("还没到这一天，不能提前写。"));
    }
    let (name, mime, data) = read_user_file(Path::new(&path))?;
    let mut inner = state.lock_inner()?;
    let vault = require_vault(&mut inner)?;
    attach_prepared(vault, &date, name, mime, data)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentAdd {
    pub meta: AttachmentMeta,
    pub preview: Option<Vec<u8>>,
}

#[tauri::command]
pub fn get_attachment(state: State<AppState>, id: String) -> AppResult<AttachmentData> {
    let inner = state.lock_inner()?;
    let vault = inner.vault.as_ref().ok_or(AppError::Locked)?;
    let (meta, data) = vault.read_attachment(&id)?;
    Ok(AttachmentData { meta, data })
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentData {
    pub meta: AttachmentMeta,
    pub data: Vec<u8>,
}

#[tauri::command]
pub fn open_attachment(app: AppHandle, state: State<AppState>, id: String) -> AppResult<()> {
    let (meta, data) = {
        let inner = state.lock_inner()?;
        let vault = inner.vault.as_ref().ok_or(AppError::Locked)?;
        vault.read_attachment(&id)?
    };
    let data_dir = {
        let inner = state.lock_inner()?;
        inner
            .vault
            .as_ref()
            .map(|v| v.dir.clone())
            .or(inner.data_dir.clone())
            .ok_or(AppError::Locked)?
    };
    let base = std::env::temp_dir().join(format!("rijibu-open-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&base)?;
    let filename = safe_open_name(&meta.name);
    let path = base.join(filename);
    assert_temp_open_path(&path, &data_dir)?;
    fs::write(&path, data)?;
    if let Ok(mut temps) = state.temps.lock() {
        temps.push(path.clone());
    }
    app.opener()
        .open_path(path.to_string_lossy().to_string(), None::<String>)
        .map_err(|_| AppError::msg("无法打开这份附件。"))?;
    Ok(())
}

fn safe_open_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    if cleaned.trim().is_empty() {
        "附件".into()
    } else {
        cleaned
    }
}

#[tauri::command]
pub fn remove_attachment(state: State<AppState>, date: String, id: String) -> AppResult<Entry> {
    let mut inner = state.lock_inner()?;
    let vault = require_vault(&mut inner)?;
    vault.remove_attachment(&date, &id)?;
    if let Some(entry) = vault.payload.entries.get_mut(&date) {
        let needle = format!("data-attachment-id=\"{id}\"");
        entry.html = strip_img_with(&entry.html, &needle);
        entry.updated_at = Some(now_iso());
    }
    // persist html cleanup
    if let Some(e) = vault.payload.entries.get(&date).cloned() {
        vault.upsert_entry(e)?;
    }
    Ok(vault
        .payload
        .entries
        .get(&date)
        .cloned()
        .unwrap_or_else(|| Entry::new(&date)))
}

fn strip_img_with(html: &str, needle: &str) -> String {
    let mut rest = html;
    let mut out = String::new();
    while let Some(start) = rest.find("<img") {
        out.push_str(&rest[..start]);
        if let Some(end_rel) = rest[start..].find('>') {
            let tag = &rest[start..start + end_rel + 1];
            if tag.contains(needle) {
                // skip tag
            } else {
                out.push_str(tag);
            }
            rest = &rest[start + end_rel + 1..];
        } else {
            out.push_str(&rest[start..]);
            return out;
        }
    }
    out.push_str(rest);
    out
}

#[tauri::command]
pub fn update_settings(state: State<AppState>, settings: Settings) -> AppResult<Settings> {
    let mut inner = state.lock_inner()?;
    let vault = require_vault(&mut inner)?;
    vault.payload.settings = settings;
    vault.persist()?;
    let _ = apply_auto_start(vault.payload.settings.auto_start);
    Ok(vault.payload.settings.clone())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub dev_build: bool,
    pub default_backup_dir: String,
}

#[tauri::command]
pub fn runtime_info() -> AppResult<RuntimeInfo> {
    Ok(RuntimeInfo {
        dev_build: is_dev_build(),
        default_backup_dir: default_backup_dir()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| "文档\\日记簿备份".into()),
    })
}

#[tauri::command]
pub fn write_scheduled_backup(state: State<AppState>, folder: Option<String>) -> AppResult<Settings> {
    let mut inner = state.lock_inner()?;
    let vault = require_vault(&mut inner)?;
    let folder = folder
        .unwrap_or_else(|| vault.payload.settings.scheduled_backup_folder.clone())
        .trim()
        .to_string();
    if folder.is_empty() {
        vault.payload.settings.last_backup_error =
            Some("上次没能把备份复制到指定的位置。请先选定一个文件夹。".into());
        vault.persist()?;
        return Ok(vault.payload.settings.clone());
    }
    let dest_dir = PathBuf::from(&folder);
    if let Err(_) = fs::create_dir_all(&dest_dir) {
        vault.payload.settings.last_backup_error =
            Some("上次没能把备份复制到指定的位置。".into());
        vault.persist()?;
        return Ok(vault.payload.settings.clone());
    }
    let name = default_export_name("backup");
    let dest = dest_dir.join(&name);
    let tmp = dest_dir.join(format!("{name}.tmp"));
    let _ = fs::remove_file(&tmp);
    if let Err(_) = vault.write_backup(&tmp) {
        let _ = fs::remove_file(&tmp);
        vault.payload.settings.last_backup_error =
            Some("上次没能把备份复制到指定的位置。".into());
        vault.persist()?;
        return Ok(vault.payload.settings.clone());
    }
    if dest.exists() {
        let _ = fs::remove_file(&dest);
    }
    if fs::rename(&tmp, &dest).is_err() {
        let copied = fs::copy(&tmp, &dest).is_ok();
        let _ = fs::remove_file(&tmp);
        if !copied {
            vault.payload.settings.last_backup_error =
                Some("上次没能把备份复制到指定的位置。".into());
            vault.persist()?;
            return Ok(vault.payload.settings.clone());
        }
    }
    vault.payload.settings.scheduled_backup_folder = folder;
    vault.payload.settings.last_backup_at = Some(now_iso());
    vault.payload.settings.last_backup_error = None;
    vault.persist()?;
    Ok(vault.payload.settings.clone())
}

#[tauri::command]
pub fn change_password(
    state: State<AppState>,
    current: String,
    new_password: String,
) -> AppResult<()> {
    if new_password.chars().count() < 4 {
        return Err(AppError::msg("新密码请至少设定 4 个字符。"));
    }
    let mut inner = state.lock_inner()?;
    let vault = require_vault(&mut inner)?;
    vault.change_password(&current, &new_password)
}

#[tauri::command]
pub fn backup_diary(app: AppHandle, state: State<AppState>) -> AppResult<Option<String>> {
    let default_name = default_export_name("backup");
    let picked = app
        .dialog()
        .file()
        .set_title("保存备份")
        .set_file_name(&default_name)
        .add_filter("日记簿备份", &["rijibu"])
        .blocking_save_file();
    let Some(FilePath::Path(path)) = picked else {
        return Ok(None);
    };
    let inner = state.lock_inner()?;
    let vault = inner.vault.as_ref().ok_or(AppError::Locked)?;
    vault.write_backup(&path)?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn inspect_backup(path: String) -> AppResult<bool> {
    Ok(looks_like_backup(Path::new(&path)))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePreview {
    pub dates: Vec<String>,
    pub conflicts: Vec<ConflictItem>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictItem {
    pub date: String,
    pub current_title: String,
    pub incoming_title: String,
}

#[tauri::command]
pub fn prepare_restore(
    state: State<AppState>,
    path: String,
    password: String,
) -> AppResult<RestorePreview> {
    let tmp = tempfile_restore_dir()?;
    extract_backup(Path::new(&path), &tmp)?;
    let incoming = match OpenVault::open(&tmp, &password) {
        Ok(v) => {
            reset_fail(&state);
            v
        }
        Err(e) => {
            let _ = fs::remove_dir_all(&tmp);
            if matches!(e, AppError::WrongPassword) {
                apply_fail_delay(&state);
                return Err(AppError::msg("密码不对，打不开这份备份。"));
            }
            return Err(e);
        }
    };
    let mut dates: Vec<String> = incoming.payload.entries.keys().cloned().collect();
    dates.sort();
    dates.reverse();
    let inner = state.lock_inner()?;
    let mut conflicts = Vec::new();
    if let Some(current) = inner.vault.as_ref() {
        for (date, inc) in &incoming.payload.entries {
            if let Some(cur) = current.payload.entries.get(date) {
                if cur.is_written() && inc.is_written() {
                    conflicts.push(ConflictItem {
                        date: date.clone(),
                        current_title: preview_title(cur),
                        incoming_title: preview_title(inc),
                    });
                }
            }
        }
    }
    let _ = incoming;
    let _ = fs::remove_dir_all(&tmp);
    Ok(RestorePreview { dates, conflicts })
}

fn preview_title(e: &Entry) -> String {
    if !e.title.trim().is_empty() {
        e.title.trim().to_string()
    } else {
        let t = strip_tags(&e.html);
        t.chars().take(24).collect()
    }
}

fn tempfile_restore_dir() -> AppResult<PathBuf> {
    let dir = std::env::temp_dir().join(format!("rijibu-restore-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreDecision {
    pub date: String,
    pub action: String, // skip | replace | keep_both
}

#[tauri::command]
pub fn apply_restore(
    app: AppHandle,
    state: State<AppState>,
    path: String,
    password: String,
    decisions: Vec<RestoreDecision>,
    data_dir: Option<String>,
) -> AppResult<SessionInfo> {
    let tmp = tempfile_restore_dir()?;
    extract_backup(Path::new(&path), &tmp)?;
    let incoming = match OpenVault::open(&tmp, &password) {
        Ok(v) => {
            reset_fail(&state);
            v
        }
        Err(e) => {
            let _ = fs::remove_dir_all(&tmp);
            if matches!(e, AppError::WrongPassword) {
                apply_fail_delay(&state);
                return Err(AppError::msg("密码不对，打不开这份备份。"));
            }
            return Err(e);
        }
    };

    let mut inner = state.lock_inner()?;
    if inner.vault.is_none() {
        // New machine / empty: place backup as the data folder.
        let dest = if let Some(d) = data_dir {
            PathBuf::from(d)
        } else {
            default_data_dir()?
        };
        if folder_has_vault(&dest) {
            let _ = fs::remove_dir_all(&tmp);
            return Err(AppError::msg(
                "这个位置已经有一本日记了。请换一个文件夹，或先打开已有的日记再恢复。",
            ));
        }
        fs::create_dir_all(&dest)?;
        copy_data_dir(&tmp, &dest)?;
        let _ = fs::remove_dir_all(&tmp);
        drop(inner);
        return unlock_at(&app, &state, &dest, &password);
    }

    // Merge into the currently open vault, re-encrypting attachments with the current key.
    let map: HashMap<String, String> = decisions
        .into_iter()
        .map(|d| (d.date, d.action))
        .collect();
    let vault = require_vault(&mut inner)?;
    let mut incoming_entries: Vec<Entry> = incoming.payload.entries.values().cloned().collect();
    incoming_entries.sort_by(|a, b| a.date.cmp(&b.date));
    for inc in incoming_entries {
        let exists = vault
            .payload
            .entries
            .get(&inc.date)
            .map(|e| e.is_written())
            .unwrap_or(false);
        let action = map
            .get(&inc.date)
            .cloned()
            .unwrap_or_else(|| if exists { "skip".into() } else { "replace".into() });
        if exists && action == "skip" {
            continue;
        }
        if exists && action == "keep_both" {
            merge_keep_both(vault, &incoming, inc)?;
            continue;
        }
        // replace or no existing
        replace_with_incoming(vault, &incoming, inc)?;
    }
    vault.persist()?;
    let info = session_of(vault);
    let _ = fs::remove_dir_all(&tmp);
    Ok(info)
}

fn copy_incoming_attachment(
    dest: &mut OpenVault,
    src: &OpenVault,
    date: &str,
    att: &AttachmentMeta,
) -> AppResult<AttachmentMeta> {
    let (_meta, bytes) = src.read_attachment(&att.id)?;
    dest.attach(date, &att.name, &att.mime, &bytes, &att.kind)
}

fn rewrite_ids(html: &str, map: &HashMap<String, String>) -> String {
    let mut out = html.to_string();
    for (old, new) in map {
        out = out.replace(&format!("data-attachment-id=\"{old}\""), &format!("data-attachment-id=\"{new}\""));
        out = out.replace(&format!("attachment:{old}"), &format!("attachment:{new}"));
    }
    out
}

fn replace_with_incoming(dest: &mut OpenVault, src: &OpenVault, inc: Entry) -> AppResult<()> {
    // drop current attachments for this date
    if let Some(old) = dest.payload.entries.get(&inc.date).cloned() {
        for a in old.attachments {
            let _ = dest.remove_attachment(&inc.date, &a.id);
        }
    }
    let mut id_map = HashMap::new();
    let mut new_atts = Vec::new();
    for att in &inc.attachments {
        let meta = copy_incoming_attachment(dest, src, &inc.date, att)?;
        id_map.insert(att.id.clone(), meta.id.clone());
        new_atts.push(meta);
    }
    let mut entry = inc.clone();
    entry.html = rewrite_ids(&inc.html, &id_map);
    entry.attachments = Vec::new(); // attach() already pushed; we'll set explicitly after clearing dupes
    // attach() already inserted metas; reset to the mapped list
    if let Some(e) = dest.payload.entries.get_mut(&entry.date) {
        e.title = entry.title.clone();
        e.html = entry.html.clone();
        e.created_at = entry.created_at.clone().or(e.created_at.clone());
        e.updated_at = Some(now_iso());
        e.attachments = new_atts;
    } else {
        entry.attachments = new_atts;
        dest.payload.entries.insert(entry.date.clone(), entry);
    }
    dest.persist()?;
    Ok(())
}

fn merge_keep_both(dest: &mut OpenVault, src: &OpenVault, inc: Entry) -> AppResult<()> {
    let mut id_map = HashMap::new();
    let date = inc.date.clone();
    let mut added = Vec::new();
    for att in &inc.attachments {
        let meta = copy_incoming_attachment(dest, src, &date, att)?;
        id_map.insert(att.id.clone(), meta.id.clone());
        added.push(meta);
    }
    let incoming_html = rewrite_ids(&inc.html, &id_map);
    let current = dest
        .payload
        .entries
        .entry(date.clone())
        .or_insert_with(|| Entry::new(&date));
    if !inc.title.trim().is_empty() && inc.title.trim() != current.title.trim() {
        if current.title.trim().is_empty() {
            current.title = inc.title.clone();
        } else {
            current.title = format!("{} / {}", current.title, inc.title);
        }
    }
    let block_title = if inc.title.trim().is_empty() {
        String::new()
    } else {
        format!("<h2>{}</h2>", escape_min(&inc.title))
    };
    let addition = format!(
        "<hr><p>以下是从备份里留下的一版</p>{block_title}{incoming_html}"
    );
    current.html = format!("{}{}", current.html, addition);
    current.updated_at = Some(now_iso());
    // attachments already added via attach()
    let _ = added;
    dest.persist()?;
    Ok(())
}

fn escape_min(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

#[tauri::command]
pub fn export_diary(
    app: AppHandle,
    state: State<AppState>,
    kind: String,
    from: Option<String>,
    to: Option<String>,
) -> AppResult<Option<String>> {
    let (filter_name, ext, title) = match kind.as_str() {
        "txt" => ("纯文本", "txt", "导出纯文本"),
        "md" => ("Markdown", "md", "导出 Markdown"),
        "html" => ("网页", "html", "导出网页"),
        _ => return Err(AppError::msg("不支持这种导出方式。")),
    };
    let default_name = default_export_name(&kind);
    let picked = app
        .dialog()
        .file()
        .set_title(title)
        .set_file_name(&default_name)
        .add_filter(filter_name, &[ext])
        .blocking_save_file();
    let Some(FilePath::Path(path)) = picked else {
        return Ok(None);
    };
    let inner = state.lock_inner()?;
    let vault = inner.vault.as_ref().ok_or(AppError::Locked)?;
    export_kind(
        vault,
        &kind,
        &path,
        from.as_deref().filter(|s| !s.is_empty()),
        to.as_deref().filter(|s| !s.is_empty()),
    )?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn data_location(state: State<AppState>) -> AppResult<String> {
    let inner = state.lock_inner()?;
    let dir = inner
        .data_dir
        .as_ref()
        .or(inner.vault.as_ref().map(|v| &v.dir))
        .ok_or_else(|| AppError::msg("还没有设定存放位置。"))?;
    Ok(dir.to_string_lossy().to_string())
}

fn relocate_data_dir(state: &State<AppState>, dest: PathBuf) -> AppResult<String> {
    let mut inner = state.lock_inner()?;
    let src = {
        let vault = require_vault(&mut inner)?;
        let src = vault.dir.clone();
        if dest == src {
            return Ok(dest.to_string_lossy().to_string());
        }
        if folder_has_vault(&dest) {
            return Err(AppError::msg("这个位置已经有一本日记了，请换一个空文件夹。"));
        }
        fs::create_dir_all(&dest)?;
        vault.persist()?;
        copy_data_dir(&src, &dest)?;
        if let Err(e) = verify_copy(&src, &dest) {
            let _ = fs::remove_file(dest.join(crate::vault::VAULT_FILE));
            return Err(e);
        }
        vault.dir = dest.clone();
        src
    };
    remember_dir(&inner, &dest)?;
    inner.data_dir = Some(dest.clone());
    let _ = fs::remove_file(src.join(crate::vault::VAULT_FILE));
    let _ = fs::remove_file(src.join(crate::vault::VAULT_BAK));
    let _ = fs::remove_file(src.join(crate::vault::PREFS_FILE));
    let _ = fs::remove_dir_all(src.join(crate::vault::ATTACH_DIR));
    let _ = fs::remove_dir_all(src.join(crate::vault::DRAFT_DIR));
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
pub fn change_data_location(app: AppHandle, state: State<AppState>) -> AppResult<String> {
    let picked = app
        .dialog()
        .file()
        .set_title("选择新的存放位置")
        .blocking_pick_folder();
    let Some(FilePath::Path(dest)) = picked else {
        return Err(AppError::msg("已取消。"));
    };
    relocate_data_dir(&state, dest)
}

#[tauri::command]
pub fn change_data_location_to(state: State<AppState>, path: String) -> AppResult<String> {
    let dest = PathBuf::from(path.trim());
    if dest.as_os_str().is_empty() {
        return Err(AppError::msg("请选择一个文件夹。"));
    }
    relocate_data_dir(&state, dest)
}

#[tauri::command]
pub fn open_data_folder(app: AppHandle, state: State<AppState>) -> AppResult<()> {
    let inner = state.lock_inner()?;
    let dir = inner
        .data_dir
        .as_ref()
        .or(inner.vault.as_ref().map(|v| &v.dir))
        .ok_or_else(|| AppError::msg("还没有设定存放位置。"))?;
    if !dir.exists() {
        return Err(AppError::VaultMissing);
    }
    app.opener()
        .open_path(dir.to_string_lossy().to_string(), None::<String>)
        .map_err(|_| AppError::msg("无法打开这个文件夹。"))?;
    Ok(())
}

#[tauri::command]
pub fn relink_folder(
    app: AppHandle,
    state: State<AppState>,
    data_dir: String,
    password: String,
) -> AppResult<SessionInfo> {
    let dir = PathBuf::from(data_dir.trim());
    if !folder_has_vault(&dir) {
        return Err(AppError::VaultMissing);
    }
    unlock_at(&app, &state, &dir, &password)
}

#[tauri::command]
pub fn today() -> String {
    today_key()
}

#[cfg(test)]
mod temp_tests {
    use super::*;
    use std::fs;

    #[test]
    fn open_copy_stays_out_of_data_folder_and_is_swept() {
        let data = tempfile::tempdir().unwrap();
        let tmp_base = std::env::temp_dir().join(format!("rijibu-open-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&tmp_base).unwrap();
        let path = tmp_base.join("note.txt");
        fs::write(&path, b"temporary-plain").unwrap();
        assert_temp_open_path(&path, data.path()).unwrap();
        // must not accept a path inside the diary folder
        let bad = data.path().join("note.txt");
        fs::write(&bad, b"should-not-be-used").unwrap();
        assert!(assert_temp_open_path(&bad, data.path()).is_err());
        sweep_rijibu_temps();
        assert!(!tmp_base.exists(), "temp open folder should be removed");
        // diary folder must still hold only what we wrote there
        assert!(bad.exists());
        fs::remove_file(&bad).unwrap();
    }

}
