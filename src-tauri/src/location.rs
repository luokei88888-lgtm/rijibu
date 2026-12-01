use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::vault::folder_has_vault;

const LOCATION_FILE: &str = "location.json";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocationFile {
    pub data_dir: String,
}

pub fn app_config_dir(app_data: &Path) -> PathBuf {
    app_data.to_path_buf()
}

pub fn location_path(app_data: &Path) -> PathBuf {
    app_data.join(LOCATION_FILE)
}

pub fn default_data_dir() -> AppResult<PathBuf> {
    let home = dirs_next_documents()?;
    Ok(home.join("日记簿"))
}

pub fn default_backup_dir() -> AppResult<PathBuf> {
    let home = dirs_next_documents()?;
    Ok(home.join("日记簿备份"))
}

fn dirs_next_documents() -> AppResult<PathBuf> {
    // Prefer the Windows Documents folder without extra crates.
    if let Some(user) = std::env::var_os("USERPROFILE") {
        let docs = PathBuf::from(&user).join("Documents");
        if docs.exists() {
            return Ok(docs);
        }
        // Localized Windows may use "文档"
        let zh = PathBuf::from(&user).join("文档");
        if zh.exists() {
            return Ok(zh);
        }
        return Ok(docs);
    }
    Err(AppError::msg("找不到「文档」文件夹。"))
}

pub fn load_data_dir(app_data: &Path) -> Option<PathBuf> {
    let path = location_path(app_data);
    let text = fs::read_to_string(path).ok()?;
    let parsed: LocationFile = serde_json::from_str(&text).ok()?;
    if parsed.data_dir.trim().is_empty() {
        return None;
    }
    Some(PathBuf::from(parsed.data_dir))
}

pub fn save_data_dir(app_data: &Path, data_dir: &Path) -> AppResult<()> {
    fs::create_dir_all(app_data)?;
    let payload = LocationFile {
        data_dir: data_dir.to_string_lossy().to_string(),
    };
    let text = serde_json::to_string_pretty(&payload)
        .map_err(|_| AppError::msg("无法记住存放位置。"))?;
    fs::write(location_path(app_data), text)?;
    Ok(())
}

pub fn is_cloudish(path: &Path) -> bool {
    let s = path.to_string_lossy().to_lowercase();
    const KEYS: &[&str] = &[
        "onedrive",
        "dropbox",
        "google drive",
        "googledrive",
        "icloud",
        "baidu",
        "百度",
        "坚果云",
        "nutstore",
        "aliyundrive",
        "阿里云盘",
        "alicloud",
        "pcloud",
        "box sync",
        "mega",
        "天翼云",
        "微云",
        "同步空间",
        "jianying",
        "nextcloud",
        "synology",
        "resilio",
        "seafile",
    ];
    KEYS.iter().any(|k| s.contains(*k))
}

pub fn cloud_warning(path: &Path) -> Option<String> {
    if is_cloudish(path) {
        Some("这个文件夹可能会被网盘同步。日记仍然加密，但请留意同步是否完整。".into())
    } else {
        None
    }
}

pub fn resolve_startup(app_data: &Path) -> Startup {
    if let Some(dir) = load_data_dir(app_data) {
        if folder_has_vault(&dir) {
            return Startup::Locked(dir);
        }
        return Startup::Missing(dir);
    }
    if let Ok(default) = default_data_dir() {
        if folder_has_vault(&default) {
            return Startup::Locked(default);
        }
    }
    Startup::Setup
}

pub enum Startup {
    Setup,
    Locked(PathBuf),
    Missing(PathBuf),
}
