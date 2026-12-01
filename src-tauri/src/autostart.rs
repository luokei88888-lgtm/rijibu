//! Current-user autostart. Never writes a Run key while the exe lives
//! under src-tauri\target, so a dev session cannot point the real
//! machine at a debug binary.

use crate::error::AppResult;
#[cfg(windows)]
use std::path::PathBuf;
#[cfg(windows)]
use crate::error::AppError;

const VALUE_NAME: &str = "日记簿";
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

pub fn is_dev_build() -> bool {
    match std::env::current_exe() {
        Ok(path) => {
            let s = path.to_string_lossy().replace('/', "\\").to_lowercase();
            s.contains("\\src-tauri\\target\\")
        }
        Err(_) => true,
    }
}

pub fn apply_auto_start(enabled: bool) -> AppResult<bool> {
    if is_dev_build() {
        return Ok(false);
    }
    #[cfg(windows)]
    {
        if enabled {
            set_run_value()?;
        } else {
            delete_run_value();
        }
        Ok(true)
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Ok(false)
    }
}

#[cfg(windows)]
fn exe_quoted() -> AppResult<String> {
    let path = std::env::current_exe().map_err(|_| AppError::msg("找不到日记簿程序。"))?;
    let path = canonicalize_safe(path);
    let display = path.to_string_lossy();
    if display.contains(' ') || display.chars().any(|c| matches!(c, '"')) {
        Ok(format!("\"{}\"", display.replace('"', "")))
    } else {
        Ok(display.into_owned())
    }
}

#[cfg(windows)]
fn canonicalize_safe(path: PathBuf) -> PathBuf {
    match path.canonicalize() {
        Ok(p) => {
            // Windows canonicalize prefixes \\?\ which reg.exe does not want.
            let s = p.to_string_lossy();
            if let Some(rest) = s.strip_prefix(r"\\?\") {
                PathBuf::from(rest)
            } else {
                p
            }
        }
        Err(_) => path,
    }
}

#[cfg(windows)]
fn set_run_value() -> AppResult<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let exe = exe_quoted()?;
    let out = std::process::Command::new("reg")
        .args(["add", RUN_KEY, "/v", VALUE_NAME, "/t", "REG_SZ", "/d", &exe, "/f"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|_| AppError::msg("没法改开机启动项。"))?;
    if !out.status.success() {
        return Err(AppError::msg("没法改开机启动项。"));
    }
    Ok(())
}

#[cfg(windows)]
fn delete_run_value() {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let _ = std::process::Command::new("reg")
        .args(["delete", RUN_KEY, "/v", VALUE_NAME, "/f"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}
