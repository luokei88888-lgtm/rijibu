use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use chrono::Local;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::crypto::{
    check_verifier, derive_key, encrypt, decrypt, make_verifier, random_salt, KdfParams, MasterKey,
    SALT_LEN,
};
use crate::error::{AppError, AppResult};

pub const VAULT_FILE: &str = "diary.vault";
pub const VAULT_TMP: &str = "diary.vault.tmp";
pub const VAULT_BAK: &str = "diary.vault.bak";
pub const PREFS_FILE: &str = "appearance.txt";
pub const ATTACH_DIR: &str = "attachments";
pub const DRAFT_DIR: &str = "drafts";
pub const MAGIC: &[u8; 8] = b"RIJIBU1\n";
pub const FORMAT_VERSION: u8 = 1;
pub const KDF_ARGON2ID: u8 = 1;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub theme: String,
    pub font_size: String,
    pub reduce_motion: bool,
    pub show_word_count: bool,
    pub strip_photo_location: bool,
    pub show_lunar: bool,
    pub show_on_this_day: bool,
    pub auto_start: bool,
    pub scheduled_backup_enabled: bool,
    pub scheduled_backup_interval: String,
    pub scheduled_backup_folder: String,
    pub last_backup_at: Option<String>,
    pub last_backup_error: Option<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "light".into(),
            font_size: "medium".into(),
            reduce_motion: false,
            show_word_count: true,
            strip_photo_location: true,
            show_lunar: false,
            show_on_this_day: true,
            auto_start: false,
            scheduled_backup_enabled: false,
            scheduled_backup_interval: "7".into(),
            scheduled_backup_folder: String::new(),
            last_backup_at: None,
            last_backup_error: None,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentMeta {
    pub id: String,
    pub name: String,
    pub mime: String,
    pub size: u64,
    pub kind: String, // "image" | "file"
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub date: String,
    pub title: String,
    pub html: String,
    #[serde(default)]
    pub weather: String,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
    pub attachments: Vec<AttachmentMeta>,
}

impl Entry {
    pub fn new(date: impl Into<String>) -> Self {
        Self {
            date: date.into(),
            title: String::new(),
            html: String::new(),
            weather: String::new(),
            created_at: None,
            updated_at: None,
            attachments: Vec::new(),
        }
    }

    pub fn is_written(&self) -> bool {
        let text = strip_tags(&self.html);
        !self.title.trim().is_empty()
            || !text.is_empty()
            || !self.weather.trim().is_empty()
            || !self.attachments.is_empty()
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultPayload {
    pub version: u32,
    pub settings: Settings,
    pub entries: HashMap<String, Entry>,
}

impl Default for VaultPayload {
    fn default() -> Self {
        Self {
            version: 1,
            settings: Settings::default(),
            entries: HashMap::new(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub date: String,
    pub title: String,
    pub html: String,
    #[serde(default)]
    pub weather: String,
    pub saved_at: String,
}

pub struct OpenVault {
    pub dir: PathBuf,
    pub key: MasterKey,
    pub salt: [u8; SALT_LEN],
    pub kdf: KdfParams,
    pub verifier: Vec<u8>,
    pub payload: VaultPayload,
}

fn read_all(path: &Path) -> AppResult<Vec<u8>> {
    let mut f = File::open(path)?;
    let mut buf = Vec::new();
    f.read_to_end(&mut buf)?;
    Ok(buf)
}

fn write_atomic(path: &Path, data: &[u8]) -> AppResult<()> {
    let tmp = path.with_extension("tmp-write");
    {
        let mut f = File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    if path.exists() {
        let bak = path.with_extension("bak-write");
        let _ = fs::remove_file(&bak);
        fs::rename(path, &bak)?;
        if let Err(e) = fs::rename(&tmp, path) {
            let _ = fs::rename(&bak, path);
            let _ = fs::remove_file(&tmp);
            return Err(e.into());
        }
        let _ = fs::remove_file(&bak);
    } else if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}

fn le_u16(v: u16) -> [u8; 2] {
    v.to_le_bytes()
}
fn le_u32(v: u32) -> [u8; 4] {
    v.to_le_bytes()
}

fn parse_u16(buf: &[u8], off: &mut usize) -> AppResult<u16> {
    if *off + 2 > buf.len() {
        return Err(AppError::msg("日记文件已损坏，无法打开。"));
    }
    let v = u16::from_le_bytes(buf[*off..*off + 2].try_into().unwrap());
    *off += 2;
    Ok(v)
}
fn parse_u32(buf: &[u8], off: &mut usize) -> AppResult<u32> {
    if *off + 4 > buf.len() {
        return Err(AppError::msg("日记文件已损坏，无法打开。"));
    }
    let v = u32::from_le_bytes(buf[*off..*off + 4].try_into().unwrap());
    *off += 4;
    Ok(v)
}

pub fn vault_path(dir: &Path) -> PathBuf {
    dir.join(VAULT_FILE)
}

pub fn folder_has_vault(dir: &Path) -> bool {
    let p = vault_path(dir);
    if let Ok(mut f) = File::open(p) {
        let mut magic = [0u8; 8];
        if f.read_exact(&mut magic).is_ok() {
            return &magic == MAGIC;
        }
    }
    false
}

pub fn encode_vault_file(
    salt: &[u8],
    kdf: &KdfParams,
    verifier: &[u8],
    payload_enc: &[u8],
) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(MAGIC);
    out.push(FORMAT_VERSION);
    out.push(KDF_ARGON2ID);
    out.extend_from_slice(&le_u32(kdf.m_cost));
    out.extend_from_slice(&le_u32(kdf.t_cost));
    out.extend_from_slice(&le_u32(kdf.p_cost));
    out.extend_from_slice(&le_u16(salt.len() as u16));
    out.extend_from_slice(salt);
    out.extend_from_slice(&le_u16(verifier.len() as u16));
    out.extend_from_slice(verifier);
    out.extend_from_slice(&(payload_enc.len() as u64).to_le_bytes());
    out.extend_from_slice(payload_enc);
    out
}

struct ParsedVault {
    salt: Vec<u8>,
    kdf: KdfParams,
    verifier: Vec<u8>,
    payload_enc: Vec<u8>,
}

fn parse_vault_file(buf: &[u8]) -> AppResult<ParsedVault> {
    if buf.len() < 8 || &buf[..8] != MAGIC {
        return Err(AppError::msg("这不像是日记簿保存的文件。"));
    }
    let mut off = 8;
    if off >= buf.len() {
        return Err(AppError::msg("日记文件已损坏，无法打开。"));
    }
    let version = buf[off];
    off += 1;
    if version != FORMAT_VERSION {
        return Err(AppError::msg("这份日记是用更新的版本保存的，当前程序打不开。"));
    }
    if off >= buf.len() {
        return Err(AppError::msg("日记文件已损坏，无法打开。"));
    }
    let kdf_id = buf[off];
    off += 1;
    if kdf_id != KDF_ARGON2ID {
        return Err(AppError::msg("这份日记无法用当前程序打开。"));
    }
    let m_cost = parse_u32(buf, &mut off)?;
    let t_cost = parse_u32(buf, &mut off)?;
    let p_cost = parse_u32(buf, &mut off)?;
    let salt_len = parse_u16(buf, &mut off)? as usize;
    if off + salt_len > buf.len() {
        return Err(AppError::msg("日记文件已损坏，无法打开。"));
    }
    let salt = buf[off..off + salt_len].to_vec();
    off += salt_len;
    let ver_len = parse_u16(buf, &mut off)? as usize;
    if off + ver_len > buf.len() {
        return Err(AppError::msg("日记文件已损坏，无法打开。"));
    }
    let verifier = buf[off..off + ver_len].to_vec();
    off += ver_len;
    if off + 8 > buf.len() {
        return Err(AppError::msg("日记文件已损坏，无法打开。"));
    }
    let pay_len = u64::from_le_bytes(buf[off..off + 8].try_into().unwrap()) as usize;
    off += 8;
    if off + pay_len != buf.len() {
        return Err(AppError::msg("日记文件已损坏，无法打开。"));
    }
    let payload_enc = buf[off..].to_vec();
    Ok(ParsedVault {
        salt,
        kdf: KdfParams {
            m_cost,
            t_cost,
            p_cost,
        },
        verifier,
        payload_enc,
    })
}

fn write_appearance(dir: &Path, settings: &Settings) -> AppResult<()> {
    // Plain appearance only — no diary text. Lets the lock screen follow the theme.
    let line = format!(
        "theme={}\nfont={}\nmotion={}\n",
        settings.theme,
        settings.font_size,
        if settings.reduce_motion { "reduce" } else { "normal" }
    );
    fs::write(dir.join(PREFS_FILE), line)?;
    Ok(())
}

pub fn read_appearance(dir: &Path) -> Settings {
    let mut s = Settings::default();
    if let Ok(text) = fs::read_to_string(dir.join(PREFS_FILE)) {
        for line in text.lines() {
            if let Some((k, v)) = line.split_once('=') {
                match k.trim() {
                    "theme" => s.theme = v.trim().to_string(),
                    "font" => s.font_size = v.trim().to_string(),
                    "motion" => s.reduce_motion = v.trim() == "reduce",
                    _ => {}
                }
            }
        }
    }
    s
}

impl OpenVault {
    pub fn create(dir: &Path, password: &str, kdf: KdfParams) -> AppResult<Self> {
        if password.chars().count() < 4 {
            return Err(AppError::msg("请至少设定 4 个字符，并请选一个你不会忘掉的密码。"));
        }
        fs::create_dir_all(dir)?;
        fs::create_dir_all(dir.join(ATTACH_DIR))?;
        fs::create_dir_all(dir.join(DRAFT_DIR))?;
        if folder_has_vault(dir) {
            return Err(AppError::msg("这个位置已经有一本日记了。请换一个文件夹，或改用「打开已有的日记」。"));
        }
        let salt = random_salt();
        let key = derive_key(password, &salt, &kdf)?;
        let verifier = make_verifier(&key)?;
        let payload = VaultPayload::default();
        let mut vault = Self {
            dir: dir.to_path_buf(),
            key,
            salt,
            kdf,
            verifier,
            payload,
        };
        vault.persist()?;
        Ok(vault)
    }

    pub fn open(dir: &Path, password: &str) -> AppResult<Self> {
        let path = vault_path(dir);
        if !path.exists() {
            return Err(AppError::VaultMissing);
        }
        let buf = read_all(&path)?;
        let parsed = parse_vault_file(&buf)?;
        let key = derive_key(password, &parsed.salt, &parsed.kdf)?;
        check_verifier(&key, &parsed.verifier)?;
        let plain = decrypt(&key, &parsed.payload_enc)?;
        let payload: VaultPayload = serde_json::from_slice(&plain)
            .map_err(|_| AppError::msg("日记文件已损坏，无法打开。"))?;
        let mut salt = [0u8; SALT_LEN];
        if parsed.salt.len() != SALT_LEN {
            return Err(AppError::msg("日记文件已损坏，无法打开。"));
        }
        salt.copy_from_slice(&parsed.salt);
        let mut vault = Self {
            dir: dir.to_path_buf(),
            key,
            salt,
            kdf: parsed.kdf,
            verifier: parsed.verifier,
            payload,
        };
        vault.recover_drafts()?;
        Ok(vault)
    }

    pub fn persist(&mut self) -> AppResult<()> {
        fs::create_dir_all(&self.dir)?;
        fs::create_dir_all(self.dir.join(ATTACH_DIR))?;
        fs::create_dir_all(self.dir.join(DRAFT_DIR))?;
        let json = serde_json::to_vec(&self.payload)
            .map_err(|_| AppError::msg("保存失败，请再试一次。"))?;
        let payload_enc = encrypt(&self.key, &json)?;
        let file = encode_vault_file(&self.salt, &self.kdf, &self.verifier, &payload_enc);
        let dest = self.dir.join(VAULT_FILE);
        let tmp = self.dir.join(VAULT_TMP);
        {
            let mut f = File::create(&tmp)?;
            f.write_all(&file)?;
            f.sync_all()?;
        }
        if dest.exists() {
            let bak = self.dir.join(VAULT_BAK);
            let _ = fs::remove_file(&bak);
            fs::copy(&dest, &bak)?;
        }
        fs::rename(&tmp, &dest)?;
        write_appearance(&self.dir, &self.payload.settings)?;
        Ok(())
    }

    pub fn change_password(&mut self, current: &str, new_password: &str) -> AppResult<()> {
        let current_key = derive_key(current, &self.salt, &self.kdf)?;
        if current_key.as_bytes() != self.key.as_bytes() {
            return Err(AppError::msg("当前密码不对。"));
        }
        if new_password.chars().count() < 4 {
            return Err(AppError::msg("新密码请至少设定 4 个字符。"));
        }
        let new_kdf = KdfParams::default();
        let new_salt = random_salt();
        let new_key = derive_key(new_password, &new_salt, &new_kdf)?;
        let new_verifier = make_verifier(&new_key)?;

        // Re-encrypt all attachments first into temp files, then swap.
        let attach_dir = self.dir.join(ATTACH_DIR);
        let mut rewritten: Vec<(PathBuf, PathBuf, PathBuf)> = Vec::new();
        if attach_dir.exists() {
            for entry in fs::read_dir(&attach_dir)? {
                let entry = entry?;
                let path = entry.path();
                if path.extension().and_then(|s| s.to_str()) != Some("enc") {
                    continue;
                }
                let packed = read_all(&path)?;
                let plain = decrypt(&self.key, &packed)?;
                let new_packed = encrypt(&new_key, &plain)?;
                let tmp = path.with_extension("enc.rekey");
                {
                    let mut f = File::create(&tmp)?;
                    f.write_all(&new_packed)?;
                    f.sync_all()?;
                }
                rewritten.push((path.clone(), tmp, path.clone()));
            }
        }

        // Re-encrypt drafts
        let draft_dir = self.dir.join(DRAFT_DIR);
        if draft_dir.exists() {
            for entry in fs::read_dir(&draft_dir)? {
                let entry = entry?;
                let path = entry.path();
                if path.extension().and_then(|s| s.to_str()) != Some("enc") {
                    continue;
                }
                let packed = read_all(&path)?;
                let plain = decrypt(&self.key, &packed)?;
                let new_packed = encrypt(&new_key, &plain)?;
                write_atomic(&path, &new_packed)?;
            }
        }

        for (_orig, tmp, dest) in &rewritten {
            fs::rename(tmp, dest)?;
        }

        self.key = new_key;
        self.salt = new_salt;
        self.kdf = new_kdf;
        self.verifier = new_verifier;
        if let Err(e) = self.persist() {
            // best-effort: attachments already re-encrypted with new key,
            // persist failure would leave mixed state; try once more then surface.
            let _ = self.persist();
            return Err(e);
        }
        Ok(())
    }

    fn recover_drafts(&mut self) -> AppResult<()> {
        let draft_dir = self.dir.join(DRAFT_DIR);
        if !draft_dir.exists() {
            return Ok(());
        }
        let mut changed = false;
        let mut to_delete = Vec::new();
        for entry in fs::read_dir(&draft_dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("enc") {
                continue;
            }
            let packed = match read_all(&path) {
                Ok(b) => b,
                Err(_) => continue,
            };
            let plain = match decrypt(&self.key, &packed) {
                Ok(p) => p,
                Err(_) => continue,
            };
            if let Ok(draft) = serde_json::from_slice::<Draft>(&plain) {
                let existing = self.payload.entries.get(&draft.date);
                let should_apply = match existing {
                    None => {
                        !draft.title.trim().is_empty()
                            || !strip_tags(&draft.html).is_empty()
                            || !draft.weather.trim().is_empty()
                    }
                    Some(e) => {
                        e.title != draft.title || e.html != draft.html || e.weather != draft.weather
                    }
                };
                if should_apply {
                    let mut e = existing.cloned().unwrap_or_else(|| Entry::new(&draft.date));
                    e.title = draft.title;
                    e.html = draft.html;
                    e.weather = draft.weather;
                    if e.created_at.is_none() {
                        e.created_at = Some(draft.saved_at.clone());
                    }
                    e.updated_at = Some(draft.saved_at);
                    self.payload.entries.insert(e.date.clone(), e);
                    changed = true;
                }
                to_delete.push(path);
            }
        }
        if changed {
            self.persist()?;
        }
        for p in to_delete {
            let _ = fs::remove_file(p);
        }
        Ok(())
    }

    pub fn save_draft(&self, date: &str, title: &str, html: &str, weather: &str) -> AppResult<()> {
        let draft = Draft {
            date: date.to_string(),
            title: title.to_string(),
            html: html.to_string(),
            weather: weather.to_string(),
            saved_at: now_iso(),
        };
        let json = serde_json::to_vec(&draft)
            .map_err(|_| AppError::msg("保存失败，请再试一次。"))?;
        let packed = encrypt(&self.key, &json)?;
        let dir = self.dir.join(DRAFT_DIR);
        fs::create_dir_all(&dir)?;
        let path = dir.join(format!("{date}.enc"));
        write_atomic(&path, &packed)?;
        Ok(())
    }

    pub fn clear_draft(&self, date: &str) {
        let path = self.dir.join(DRAFT_DIR).join(format!("{date}.enc"));
        let _ = fs::remove_file(path);
    }

    pub fn attach(&mut self, date: &str, name: &str, mime: &str, bytes: &[u8], kind: &str) -> AppResult<AttachmentMeta> {
        let id = uuid::Uuid::new_v4().to_string();
        let packed = encrypt(&self.key, bytes)?;
        let dir = self.dir.join(ATTACH_DIR);
        fs::create_dir_all(&dir)?;
        let path = dir.join(format!("{id}.enc"));
        write_atomic(&path, &packed)?;
        let meta = AttachmentMeta {
            id: id.clone(),
            name: name.to_string(),
            mime: mime.to_string(),
            size: bytes.len() as u64,
            kind: kind.to_string(),
        };
        let entry = self
            .payload
            .entries
            .entry(date.to_string())
            .or_insert_with(|| Entry::new(date));
        if entry.created_at.is_none() {
            entry.created_at = Some(now_iso());
        }
        entry.updated_at = Some(now_iso());
        entry.attachments.push(meta.clone());
        self.persist()?;
        Ok(meta)
    }

    pub fn read_attachment(&self, id: &str) -> AppResult<(AttachmentMeta, Vec<u8>)> {
        let meta = self
            .find_attachment(id)
            .ok_or_else(|| AppError::msg("找不到这份附件。"))?;
        let path = self.dir.join(ATTACH_DIR).join(format!("{id}.enc"));
        if !path.exists() {
            return Err(AppError::msg("找不到这份附件。"));
        }
        let packed = read_all(&path)?;
        let bytes = decrypt(&self.key, &packed)?;
        Ok((meta, bytes))
    }

    pub fn find_attachment(&self, id: &str) -> Option<AttachmentMeta> {
        for e in self.payload.entries.values() {
            if let Some(a) = e.attachments.iter().find(|a| a.id == id) {
                return Some(a.clone());
            }
        }
        None
    }

    pub fn remove_attachment(&mut self, date: &str, id: &str) -> AppResult<()> {
        if let Some(entry) = self.payload.entries.get_mut(date) {
            entry.attachments.retain(|a| a.id != id);
            entry.updated_at = Some(now_iso());
        }
        let path = self.dir.join(ATTACH_DIR).join(format!("{id}.enc"));
        if path.exists() {
            fs::remove_file(&path)?;
        }
        self.persist()?;
        Ok(())
    }

    pub fn upsert_entry(&mut self, mut entry: Entry) -> AppResult<()> {
        if !entry.is_written() {
            if let Some(old) = self.payload.entries.remove(&entry.date) {
                for a in old.attachments {
                    let p = self.dir.join(ATTACH_DIR).join(format!("{}.enc", a.id));
                    let _ = fs::remove_file(p);
                }
            }
            self.clear_draft(&entry.date);
            self.persist()?;
            return Ok(());
        }
        let now = now_iso();
        if let Some(old) = self.payload.entries.get(&entry.date) {
            entry.created_at = old.created_at.clone().or(Some(now.clone()));
            entry.attachments = old.attachments.clone();
        } else if entry.created_at.is_none() {
            entry.created_at = Some(now.clone());
        }
        entry.updated_at = Some(now);
        self.payload.entries.insert(entry.date.clone(), entry.clone());
        self.persist()?;
        self.clear_draft(&entry.date);
        Ok(())
    }

    pub fn write_backup(&self, dest: &Path) -> AppResult<()> {
        let file = File::create(dest)?;
        let mut zip = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        let manifest = serde_json::json!({
            "kind": "rijibu-backup",
            "version": 1,
            "savedAt": now_iso(),
        });
        zip.start_file("manifest.txt", opts)
            .map_err(|_| AppError::msg("无法写下备份文件。"))?;
        zip.write_all(format!("kind=rijibu-backup\nversion=1\nsavedAt={}\n", now_iso()).as_bytes())?;
        let _ = manifest;
        let vault_bytes = read_all(&self.dir.join(VAULT_FILE))?;
        zip.start_file(VAULT_FILE, opts)
            .map_err(|_| AppError::msg("无法写下备份文件。"))?;
        zip.write_all(&vault_bytes)?;
        if let Ok(prefs) = fs::read(self.dir.join(PREFS_FILE)) {
            zip.start_file(PREFS_FILE, opts)
                .map_err(|_| AppError::msg("无法写下备份文件。"))?;
            zip.write_all(&prefs)?;
        }
        let attach_dir = self.dir.join(ATTACH_DIR);
        if attach_dir.exists() {
            for entry in fs::read_dir(&attach_dir)? {
                let entry = entry?;
                let path = entry.path();
                if path.extension().and_then(|s| s.to_str()) != Some("enc") {
                    continue;
                }
                let name = path.file_name().unwrap().to_string_lossy();
                zip.start_file(format!("{ATTACH_DIR}/{name}"), opts)
                    .map_err(|_| AppError::msg("无法写下备份文件。"))?;
                zip.write_all(&read_all(&path)?)?;
            }
        }
        zip.finish()
            .map_err(|_| AppError::msg("无法写下备份文件。"))?;
        Ok(())
    }
}

pub fn looks_like_backup(path: &Path) -> bool {
    let Ok(file) = File::open(path) else {
        return false;
    };
    let Ok(mut zip) = zip::ZipArchive::new(file) else {
        return false;
    };
    let ok = zip.by_name(VAULT_FILE).is_ok();
    ok
}

/// Extract a backup zip into dest_dir (must be empty or a fresh temp).
pub fn extract_backup(path: &Path, dest_dir: &Path) -> AppResult<()> {
    fs::create_dir_all(dest_dir)?;
    let file = File::open(path)?;
    let mut zip = zip::ZipArchive::new(file)
        .map_err(|_| AppError::msg("这份文件不像是日记簿的备份。"))?;
    if zip.by_name(VAULT_FILE).is_err() {
        return Err(AppError::msg("这份文件不像是日记簿的备份。"));
    }
    for i in 0..zip.len() {
        let mut item = zip
            .by_index(i)
            .map_err(|_| AppError::msg("无法读取这份备份。"))?;
        let name = item.name().replace('\\', "/");
        if name.contains("..") {
            continue;
        }
        let out_path = dest_dir.join(&name);
        if name.ends_with('/') {
            fs::create_dir_all(&out_path)?;
            continue;
        }
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = File::create(&out_path)?;
        std::io::copy(&mut item, &mut out)?;
    }
    if !folder_has_vault(dest_dir) {
        return Err(AppError::msg("这份文件不像是日记簿的备份。"));
    }
    Ok(())
}

pub fn copy_data_dir(src: &Path, dest: &Path) -> AppResult<()> {
    fs::create_dir_all(dest)?;
    fs::create_dir_all(dest.join(ATTACH_DIR))?;
    fs::create_dir_all(dest.join(DRAFT_DIR))?;
    for name in [VAULT_FILE, VAULT_BAK, PREFS_FILE] {
        let from = src.join(name);
        if from.exists() {
            fs::copy(&from, dest.join(name))?;
        }
    }
    copy_enc_dir(&src.join(ATTACH_DIR), &dest.join(ATTACH_DIR))?;
    copy_enc_dir(&src.join(DRAFT_DIR), &dest.join(DRAFT_DIR))?;
    Ok(())
}

fn copy_enc_dir(src: &Path, dest: &Path) -> AppResult<()> {
    if !src.exists() {
        return Ok(());
    }
    fs::create_dir_all(dest)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_file() {
            let name = path.file_name().unwrap();
            fs::copy(&path, dest.join(name))?;
        }
    }
    Ok(())
}

pub fn verify_copy(src: &Path, dest: &Path) -> AppResult<()> {
    if !folder_has_vault(dest) {
        return Err(AppError::msg("新位置里没有完整的日记文件，没有改存放位置。"));
    }
    let a = file_hash(&src.join(VAULT_FILE))?;
    let b = file_hash(&dest.join(VAULT_FILE))?;
    if a != b {
        return Err(AppError::msg("核对时发现文件不一致，没有改存放位置。"));
    }
    let src_atts = list_enc(&src.join(ATTACH_DIR));
    let dest_atts = list_enc(&dest.join(ATTACH_DIR));
    if src_atts.len() != dest_atts.len() {
        return Err(AppError::msg("核对时发现附件不完整，没有改存放位置。"));
    }
    for name in src_atts {
        let ha = file_hash(&src.join(ATTACH_DIR).join(&name))?;
        let hb = file_hash(&dest.join(ATTACH_DIR).join(&name))?;
        if ha != hb {
            return Err(AppError::msg("核对时发现附件不一致，没有改存放位置。"));
        }
    }
    Ok(())
}

fn list_enc(dir: &Path) -> Vec<String> {
    let mut names = Vec::new();
    if let Ok(rd) = fs::read_dir(dir) {
        for entry in rd.flatten() {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) == Some("enc") {
                names.push(path.file_name().unwrap().to_string_lossy().to_string());
            }
        }
    }
    names.sort();
    names
}

fn file_hash(path: &Path) -> AppResult<[u8; 32]> {
    let data = read_all(path)?;
    let mut h = Sha256::new();
    h.update(&data);
    let out = h.finalize();
    let mut arr = [0u8; 32];
    arr.copy_from_slice(&out);
    Ok(arr)
}

pub fn now_iso() -> String {
    Local::now().to_rfc3339()
}

pub fn today_key() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

/// Elapsed time since the last backup, not calendar midnights.
/// Interval is "1", "3", or "7" days of 24 hours each.
pub fn is_backup_due(last_backup_at: Option<&str>, interval: &str, now: chrono::DateTime<Local>) -> bool {
    let Some(raw) = last_backup_at.filter(|s| !s.trim().is_empty()) else {
        return true;
    };
    let Ok(last) = chrono::DateTime::parse_from_rfc3339(raw) else {
        return true;
    };
    let days: i64 = match interval.trim() {
        "1" => 1,
        "3" => 3,
        _ => 7,
    };
    now.timestamp_millis() >= last.timestamp_millis() + days * 86_400_000
}

pub fn strip_tags(html: &str) -> String {
    let with_breaks = html
        .replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("</p>", "\n")
        .replace("</h1>", "\n")
        .replace("</h2>", "\n")
        .replace("</li>", "\n")
        .replace("</blockquote>", "\n");
    let mut out = String::new();
    let mut in_tag = false;
    for ch in with_breaks.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace('\u{00a0}', " ")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}


pub fn image_mime_from_magic(data: &[u8]) -> Option<&'static str> {
    if data.len() >= 3 && data[0] == 0xff && data[1] == 0xd8 && data[2] == 0xff {
        return Some("image/jpeg");
    }
    if data.len() >= 8 && data.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if data.len() >= 6 && (data.starts_with(b"GIF87a") || data.starts_with(b"GIF89a")) {
        return Some("image/gif");
    }
    if data.len() >= 12 && data.starts_with(b"RIFF") && &data[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if data.len() >= 2 && data.starts_with(b"BM") {
        return Some("image/bmp");
    }
    None
}

fn image_mime_from_name(name: &str) -> Option<&'static str> {
    let ext = Path::new(name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" | "jfif" | "jpe" => Some("image/jpeg"),
        "png" => Some("image/png"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "bmp" | "dib" => Some("image/bmp"),
        _ => None,
    }
}

/// Windows file pickers often leave the MIME type empty. Look at magic bytes, then the file name.
pub fn sniff_image_mime(name: &str, mime: &str, data: &[u8]) -> Option<String> {
    let declared = mime.trim().to_ascii_lowercase();
    if declared.starts_with("image/") && declared != "image/*" {
        let normalized = match declared.as_str() {
            "image/jpg" | "image/pjpeg" | "image/x-jpeg" => "image/jpeg".to_string(),
            "image/x-png" => "image/png".to_string(),
            "image/x-bmp" | "image/x-ms-bmp" => "image/bmp".to_string(),
            other => other.to_string(),
        };
        return Some(normalized);
    }
    if let Some(from_bytes) = image_mime_from_magic(data) {
        return Some(from_bytes.to_string());
    }
    image_mime_from_name(name).map(|s| s.to_string())
}

/// Classify an incoming file, strip photo location when it is a picture, and label the kind.
pub fn prepare_incoming_attachment(
    name: &str,
    mime: &str,
    data: Vec<u8>,
    strip: bool,
) -> AppResult<(Vec<u8>, String, String, &'static str)> {
    let Some(image_mime) = sniff_image_mime(name, mime, &data) else {
        return Ok((data, mime.to_string(), String::new(), "file"));
    };
    match prepare_image(&data, &image_mime, strip) {
        Ok((bytes, out_mime, ext)) => Ok((bytes, out_mime, ext, "image")),
        Err(err) => {
            let declared = mime.trim().to_ascii_lowercase();
            if declared.starts_with("image/") && declared != "image/*" {
                Err(err)
            } else {
                Ok((data, mime.to_string(), String::new(), "file"))
            }
        }
    }
}

pub fn prepare_image(bytes: &[u8], mime: &str, strip: bool) -> AppResult<(Vec<u8>, String, String)> {
    // Returns (bytes, mime, ext hint)
    if !strip {
        return Ok((bytes.to_vec(), mime.to_string(), String::new()));
    }
    let img = image::load_from_memory(bytes)
        .map_err(|_| AppError::msg("这张照片无法读取。"))?;
    let mut img = img;
    let max = 1600u32;
    if img.width() > max || img.height() > max {
        img = img.resize(max, max, image::imageops::FilterType::Triangle);
    }
    let mut out = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut out);
    img.write_to(&mut cursor, image::ImageFormat::Jpeg)
        .map_err(|_| AppError::msg("处理照片时出了问题。"))?;
    Ok((out, "image/jpeg".into(), ".jpg".into()))
}

/// Scan a data folder for leftover plaintext of `needles` (utf-8 strings or raw bytes).
pub const MAX_ATTACHMENT_BYTES: usize = 30 * 1024 * 1024;

/// Read a file the user picked, with a size cap and a MIME guess from the name.
pub fn read_user_file(path: &Path) -> AppResult<(String, String, Vec<u8>)> {
    if !path.is_file() {
        return Err(AppError::msg("找不到这份文件。"));
    }
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "附件".into());
    let data = fs::read(path).map_err(|_| AppError::msg("这份文件无法读取。"))?;
    if data.len() > MAX_ATTACHMENT_BYTES {
        return Err(AppError::msg("这份文件有点大，没有加进去。"));
    }
    let mime = mime_from_filename(&name);
    Ok((name, mime, data))
}

pub fn mime_from_filename(name: &str) -> String {
    let ext = Path::new(name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" | "jpe" | "jfif" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" | "dib" => "image/bmp",
        "pdf" => "application/pdf",
        "md" | "markdown" => "text/markdown",
        "txt" => "text/plain",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
    .into()
}

pub fn folder_contains_plaintext(dir: &Path, needles: &[&[u8]]) -> Vec<String> {
    let mut hits = Vec::new();
    fn walk(dir: &Path, needles: &[&[u8]], hits: &mut Vec<String>) {
        let Ok(rd) = fs::read_dir(dir) else { return };
        for entry in rd.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(&path, needles, hits);
                continue;
            }
            let Ok(data) = fs::read(&path) else { continue };
            for needle in needles {
                if !needle.is_empty() && contains_slice(&data, needle) {
                    hits.push(path.to_string_lossy().to_string());
                    break;
                }
            }
        }
    }
    walk(dir, needles, &mut hits);
    hits
}

fn contains_slice(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w == needle)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::KdfParams;

    fn fast_kdf() -> KdfParams {
        KdfParams {
            m_cost: 8 * 1024,
            t_cost: 1,
            p_cost: 1,
        }
    }

    #[test]
    fn create_open_wrong_password_and_plaintext_hidden() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("diary");
        let password = "only-for-automated-test";
        let secret = "月光下的秘密句子XYZ123";
        let mut vault = OpenVault::create(&dir, password, fast_kdf()).unwrap();
        let mut entry = Entry::new("2026-11-30");
        entry.title = "夜记".into();
        entry.html = format!("<p>{secret}</p>");
        entry.created_at = Some(now_iso());
        vault.upsert_entry(entry).unwrap();

        let png = tiny_png();
        vault
            .attach("2026-11-30", "window.png", "image/png", &png, "image")
            .unwrap();

        let hits = folder_contains_plaintext(
            &dir,
            &[secret.as_bytes(), &png, b"nightly plaintext should not appear"],
        );
        assert!(
            hits.is_empty(),
            "plaintext leaked in: {hits:?}"
        );
        // PNG signature should not appear either (encrypted)
        let png_sig_hits = folder_contains_plaintext(&dir, &[b"\x89PNG\r\n\x1a\n"]);
        assert!(png_sig_hits.is_empty(), "png signature leaked in {png_sig_hits:?}");

        assert!(OpenVault::open(&dir, "wrong-password").is_err());
        let opened = OpenVault::open(&dir, password).unwrap();
        let e = opened.payload.entries.get("2026-11-30").unwrap();
        assert!(e.html.contains(secret));
        assert_eq!(e.attachments.len(), 1);
        let (meta, bytes) = opened.read_attachment(&e.attachments[0].id).unwrap();
        assert_eq!(meta.name, "window.png");
        assert_eq!(bytes, png);
    }

    #[test]
    fn copy_folder_and_change_password() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("a");
        let password = "first-pass-test";
        let mut vault = OpenVault::create(&dir, password, fast_kdf()).unwrap();
        let mut entry = Entry::new("2026-01-02");
        entry.title = "搬家".into();
        entry.html = "<p>内容还在</p>".into();
        vault.upsert_entry(entry).unwrap();
        vault
            .attach("2026-01-02", "note.txt", "text/plain", b"attachment-body-secret", "file")
            .unwrap();

        let copy = tmp.path().join("b");
        copy_data_dir(&dir, &copy).unwrap();
        verify_copy(&dir, &copy).unwrap();
        assert!(OpenVault::open(&copy, "nope").is_err());
        let mut opened = OpenVault::open(&copy, password).unwrap();
        assert_eq!(opened.payload.entries["2026-01-02"].title, "搬家");
        let (_m, bytes) = opened
            .read_attachment(&opened.payload.entries["2026-01-02"].attachments[0].id)
            .unwrap();
        assert_eq!(bytes, b"attachment-body-secret");

        opened.change_password(password, "second-pass-test").unwrap();
        assert!(OpenVault::open(&copy, password).is_err());
        let again = OpenVault::open(&copy, "second-pass-test").unwrap();
        assert_eq!(again.payload.entries["2026-01-02"].title, "搬家");
        let (_m, bytes) = again
            .read_attachment(&again.payload.entries["2026-01-02"].attachments[0].id)
            .unwrap();
        assert_eq!(bytes, b"attachment-body-secret");
    }

    #[test]
    fn backup_restore_needs_password() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("src");
        let password = "backup-pass-test";
        let mut vault = OpenVault::create(&dir, password, fast_kdf()).unwrap();
        let mut entry = Entry::new("2026-03-04");
        entry.html = "<p>备份里的句子</p>".into();
        vault.upsert_entry(entry).unwrap();
        let bak = tmp.path().join("日记簿-备份.rijibu");
        vault.write_backup(&bak).unwrap();
        assert!(looks_like_backup(&bak));
        let extracted = tmp.path().join("ex");
        extract_backup(&bak, &extracted).unwrap();
        assert!(OpenVault::open(&extracted, "wrong").is_err());
        let opened = OpenVault::open(&extracted, password).unwrap();
        assert!(opened.payload.entries["2026-03-04"].html.contains("备份里的句子"));
    }

    #[test]
    fn weather_only_counts_as_written() {
        let mut entry = Entry::new("2026-11-30");
        assert!(!entry.is_written());
        entry.weather = "阴转小雨".into();
        assert!(entry.is_written());
    }

    #[test]
    fn old_settings_json_gets_new_defaults() {
        let raw = r#"{"theme":"dark","fontSize":"large","reduceMotion":true,"showWordCount":false,"stripPhotoLocation":false}"#;
        let s: Settings = serde_json::from_str(raw).unwrap();
        assert_eq!(s.theme, "dark");
        assert!(!s.show_lunar);
        assert!(s.show_on_this_day);
        assert!(!s.auto_start);
        assert!(!s.scheduled_backup_enabled);
        assert_eq!(s.scheduled_backup_interval, "7");
        assert!(s.scheduled_backup_folder.is_empty());
        assert!(s.last_backup_at.is_none());
    }

    #[test]
    fn backup_due_uses_elapsed_time() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-11-30T16:00:00+08:00")
            .unwrap()
            .with_timezone(&Local);
        assert!(is_backup_due(None, "7", now));
        let recent = "2026-11-29T16:00:01+08:00";
        assert!(!is_backup_due(Some(recent), "1", now));
        let due = "2026-11-29T16:00:00+08:00";
        assert!(is_backup_due(Some(due), "1", now));
        let mid = "2026-11-24T16:00:01+08:00";
        assert!(!is_backup_due(Some(mid), "7", now));
        let week = "2026-11-23T16:00:00+08:00";
        assert!(is_backup_due(Some(week), "7", now));
    }

    #[test]
    fn weather_settings_persist_and_scheduled_backup_restores() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("src");
        let password = "isolated-feature-test";
        let mut vault = OpenVault::create(&dir, password, fast_kdf()).unwrap();
        let mut entry = Entry::new("2026-11-30");
        entry.weather = "阴转小雨".into();
        vault.upsert_entry(entry).unwrap();
        let mut last_year = Entry::new("2025-11-30");
        last_year.html = "<p>去年的一句。</p>".into();
        vault.upsert_entry(last_year).unwrap();
        vault.payload.settings.show_lunar = true;
        vault.payload.settings.show_on_this_day = true;
        vault.payload.settings.scheduled_backup_enabled = true;
        vault.payload.settings.scheduled_backup_interval = "3".into();
        let dest_dir = tmp.path().join("backups");
        std::fs::create_dir_all(&dest_dir).unwrap();
        vault.payload.settings.scheduled_backup_folder = dest_dir.to_string_lossy().to_string();
        vault.payload.settings.last_backup_at = Some(now_iso());
        vault.persist().unwrap();

        let reopened = OpenVault::open(&dir, password).unwrap();
        assert_eq!(reopened.payload.entries["2026-11-30"].weather, "阴转小雨");
        assert!(reopened.payload.entries["2026-11-30"].is_written());
        assert!(reopened.payload.settings.show_lunar);
        assert!(reopened.payload.settings.show_on_this_day);
        assert!(reopened.payload.settings.scheduled_backup_enabled);
        assert_eq!(reopened.payload.settings.scheduled_backup_interval, "3");
        assert_eq!(
            reopened.payload.settings.scheduled_backup_folder,
            dest_dir.to_string_lossy()
        );
        assert!(reopened.payload.settings.last_backup_at.is_some());
        // plaintext weather must not sit on disk
        let hits = folder_contains_plaintext(&dir, &["阴转小雨".as_bytes()]);
        assert!(hits.is_empty(), "weather leaked in {hits:?}");

        let bak = dest_dir.join("日记簿-备份-2026-11-30.rijibu");
        reopened.write_backup(&bak).unwrap();
        assert!(looks_like_backup(&bak));
        let extracted = tmp.path().join("restored");
        extract_backup(&bak, &extracted).unwrap();
        assert!(OpenVault::open(&extracted, "wrong").is_err());
        let restored = OpenVault::open(&extracted, password).unwrap();
        assert_eq!(restored.payload.entries["2026-11-30"].weather, "阴转小雨");
        assert!(restored.payload.entries["2025-11-30"].html.contains("去年的一句"));
        assert!(restored.payload.settings.scheduled_backup_enabled);
        assert_eq!(restored.payload.settings.scheduled_backup_interval, "3");
        assert!(restored.payload.settings.show_lunar);
    }

    #[test]
    fn table_and_align_survive_sanitize_persist_and_export() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("src");
        let password = "isolated-editor-test";
        let mut vault = OpenVault::create(&dir, password, fast_kdf()).unwrap();
        let mut entry = Entry::new("2026-11-30");
        let html = concat!(
            r#"<p style="text-align: center">居中的一句</p>"#,
            r#"<table><tbody><tr><td>窗边的茶</td><td>右边</td></tr>"#,
            r#"<tr><td>下一行</td><td></td></tr></tbody></table>"#,
        );
        entry.html = crate::sanitize::sanitize_html(html);
        assert!(entry.html.contains("text-align: center"));
        assert!(entry.html.contains("<table>"));
        vault.upsert_entry(entry).unwrap();

        let opened = OpenVault::open(&dir, password).unwrap();
        let got = &opened.payload.entries["2026-11-30"].html;
        assert!(got.contains("text-align: center"), "{got}");
        assert!(got.contains("<table>"), "{got}");
        assert!(got.contains("窗边的茶"), "{got}");

        let txt = tmp.path().join("out.txt");
        crate::export::export_kind(&opened, "txt", &txt, None, None).unwrap();
        let text = std::fs::read_to_string(&txt).unwrap();
        assert!(text.contains("窗边的茶 | 右边"), "{text}");
        assert!(!text.contains("<script>"), "{text}");

        let md = tmp.path().join("out.md");
        crate::export::export_kind(&opened, "md", &md, None, None).unwrap();
        let md_text = std::fs::read_to_string(&md).unwrap();
        assert!(md_text.contains("| 窗边的茶 | 右边 |"), "{md_text}");

        let html_path = tmp.path().join("out.html");
        crate::export::export_kind(&opened, "html", &html_path, None, None).unwrap();
        let html_text = std::fs::read_to_string(&html_path).unwrap();
        assert!(html_text.contains("<table>"), "{html_text}");
        assert!(html_text.contains("text-align: center"), "{html_text}");
        assert!(html_text.contains("窗边的茶"), "{html_text}");
    }

    #[test]
    fn weather_and_body_emoji_survive_persist_and_export() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("src");
        let password = "isolated-emoji-test";
        let mut vault = OpenVault::create(&dir, password, fast_kdf()).unwrap();
        let mut entry = Entry::new("2026-12-01");
        entry.weather = "☀️ 有些冷".into();
        entry.html = crate::sanitize::sanitize_html("<p>今天很👍</p>");
        assert!(entry.is_written());
        assert!(entry.html.contains("👍"));
        vault.upsert_entry(entry).unwrap();

        let opened = OpenVault::open(&dir, password).unwrap();
        let got = &opened.payload.entries["2026-12-01"];
        assert_eq!(got.weather, "☀️ 有些冷");
        assert!(got.html.contains("👍"), "{}", got.html);

        let txt = tmp.path().join("out.txt");
        crate::export::export_kind(&opened, "txt", &txt, None, None).unwrap();
        let text = std::fs::read_to_string(&txt).unwrap();
        assert!(text.contains("晴，有些冷"), "{text}");
        assert!(!text.contains("☀️"), "{text}");
        assert!(text.contains("👍"), "{text}");
    }

    #[test]
    fn read_user_file_classifies_docx_and_png() {
        let tmp = tempfile::tempdir().unwrap();
        let docx = tmp.path().join("说明.docx");
        let png = tmp.path().join("窗边.png");
        std::fs::write(&docx, b"PK\x03\x04 fake-docx").unwrap();
        std::fs::write(&png, &tiny_png()).unwrap();

        let (name, mime, data) = read_user_file(&docx).unwrap();
        assert_eq!(name, "说明.docx");
        assert_eq!(
            mime,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        );
        assert_eq!(data, b"PK\x03\x04 fake-docx");
        let (_, _, bytes) = read_user_file(&docx).unwrap();
        let (_b, out_mime, _ext, kind) =
            prepare_incoming_attachment(&name, &mime, bytes, false).unwrap();
        assert_eq!(kind, "file");
        assert_eq!(out_mime, mime);

        let (pname, pmime, pdata) = read_user_file(&png).unwrap();
        assert_eq!(pname, "窗边.png");
        let (_b, out_mime, _ext, kind) =
            prepare_incoming_attachment(&pname, &pmime, pdata, false).unwrap();
        assert_eq!(kind, "image");
        assert_eq!(out_mime, "image/png");
    }

    #[test]
    fn attach_docx_from_path_stays_on_list_as_file() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("diary");
        let mut vault = OpenVault::create(&dir, "only-for-automated-test", fast_kdf()).unwrap();
        let docx = tmp.path().join("说明.docx");
        std::fs::write(&docx, b"PK\x03\x04 notes").unwrap();
        let (name, mime, data) = read_user_file(&docx).unwrap();
        let (bytes, mime, _ext, kind) =
            prepare_incoming_attachment(&name, &mime, data, false).unwrap();
        assert_eq!(kind, "file");
        let meta = vault.attach("2026-12-01", &name, &mime, &bytes, kind).unwrap();
        assert_eq!(meta.name, "说明.docx");
        assert_eq!(meta.kind, "file");
        let entry = &vault.payload.entries["2026-12-01"];
        assert_eq!(entry.attachments.len(), 1);
        assert!(!entry.html.contains("<img"));
    }

    #[test]
    fn read_user_file_missing_and_too_large() {
        let tmp = tempfile::tempdir().unwrap();
        let missing = tmp.path().join("没有这份.docx");
        let err = read_user_file(&missing).unwrap_err();
        assert!(format!("{err}").contains("找不到这份文件"));

        let huge = tmp.path().join("过大.bin");
        std::fs::write(&huge, vec![0u8; MAX_ATTACHMENT_BYTES + 1]).unwrap();
        let err = read_user_file(&huge).unwrap_err();
        assert!(format!("{err}").contains("有点大"));
    }

    #[test]
    fn seed_isolated_shot_vault_if_requested() {
        let Ok(dir_s) = std::env::var("RIJIBU_SEED_DIR") else {
            return;
        };
        let Ok(password) = std::env::var("RIJIBU_SHOT_PASSWORD") else {
            return;
        };
        let dir = std::path::PathBuf::from(&dir_s);
        if dir.exists() {
            let _ = std::fs::remove_dir_all(&dir);
        }
        std::fs::create_dir_all(&dir).unwrap();

        let secret = "今天下过一阵小雨，院子里的白玉兰开了。";
        let mut vault = OpenVault::create(&dir, &password, KdfParams::default()).unwrap();
        let today = today_key();
        let mut entry = Entry::new(&today);
        entry.title = "雨后".into();
        entry.html = format!("<p>{secret}</p>");
        vault.upsert_entry(entry).unwrap();

        let jpeg_path = std::env::var("RIJIBU_SEED_JPEG").ok();
        let original = if let Some(p) = jpeg_path {
            std::fs::read(p).expect("seed jpeg")
        } else {
            let img = image::RgbImage::from_pixel(64, 64, image::Rgb([200, 210, 180]));
            let mut buf = Vec::new();
            image::DynamicImage::ImageRgb8(img)
                .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Jpeg)
                .unwrap();
            buf
        };
        assert!(
            original.starts_with(b"\xff\xd8\xff"),
            "seed image should be a JPEG"
        );
        let has_exif = contains_slice(&original, b"Exif");
        let (stripped, mime, _ext) = prepare_image(&original, "image/jpeg", true).unwrap();
        assert_eq!(mime, "image/jpeg");
        assert!(stripped.starts_with(b"\xff\xd8\xff"));
        let stripped_has_exif = contains_slice(&stripped, b"Exif")
            || contains_slice(&stripped, &31u32.to_le_bytes()) && contains_slice(&stripped, b"GPS");
        vault
            .attach(&today, "窗边.jpg", "image/jpeg", &stripped, "image")
            .unwrap();

        // No openable JPEG originals and no diary plaintext in the data folder.
        let mut jpeg_soi_at_start = 0usize;
        let mut loose_images = Vec::new();
        fn walk_check(dir: &std::path::Path, soi: &mut usize, loose: &mut Vec<String>) {
            let Ok(rd) = std::fs::read_dir(dir) else { return };
            for entry in rd.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    walk_check(&path, soi, loose);
                    continue;
                }
                let name = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                if name.ends_with(".jpg")
                    || name.ends_with(".jpeg")
                    || name.ends_with(".png")
                    || name.ends_with(".gif")
                    || name.ends_with(".webp")
                {
                    loose.push(path.display().to_string());
                }
                if let Ok(mut f) = std::fs::File::open(&path) {
                    use std::io::Read;
                    let mut head = [0u8; 3];
                    if f.read(&mut head).ok() == Some(3) && head == *b"\xff\xd8\xff" {
                        *soi += 1;
                        loose.push(format!("soi:{}", path.display()));
                    }
                }
            }
        }
        walk_check(&dir, &mut jpeg_soi_at_start, &mut loose_images);
        let text_hits = folder_contains_plaintext(&dir, &[secret.as_bytes()]);

        let bak = dir.join("shot-backup.rijibu");
        vault.write_backup(&bak).unwrap();
        let extracted = dir.join("_restore_check");
        extract_backup(&bak, &extracted).unwrap();
        let wrong = OpenVault::open(&extracted, "definitely-not-the-password").is_err();
        let opened = OpenVault::open(&extracted, &password).unwrap();
        let restored_ok = opened
            .payload
            .entries
            .get(&today)
            .is_some_and(|e| e.html.contains(secret) && !e.attachments.is_empty());
        // leave the backup file out of the data folder used by the app
        let _ = std::fs::remove_dir_all(&extracted);
        let _ = std::fs::remove_file(&bak);

        println!("SEED_OK dir={}", dir.display());
        println!("today={today}");
        println!("original_has_exif={has_exif}");
        println!("stripped_has_exif={stripped_has_exif}");
        println!("jpeg_soi_at_start={jpeg_soi_at_start}");
        println!("loose_images={loose_images:?}");
        println!("plaintext_hits={text_hits:?}");
        println!("backup_wrong_password_rejected={wrong}");
        println!("backup_same_password_ok={restored_ok}");
        assert_eq!(jpeg_soi_at_start, 0, "openable JPEG left in data folder");
        assert!(loose_images.is_empty(), "loose image files: {loose_images:?}");
        assert!(text_hits.is_empty(), "plaintext leaked: {text_hits:?}");
        assert!(wrong, "wrong password must fail");
        assert!(restored_ok, "same password must open the backup");
        assert!(!stripped_has_exif, "stripped photo should not keep EXIF");
    }


    #[test]
    fn sniff_uses_magic_and_extension_when_mime_is_empty() {
        let jpeg = tiny_jpeg();
        assert_eq!(
            sniff_image_mime("a.jpg", "", &jpeg).as_deref(),
            Some("image/jpeg")
        );
        assert_eq!(
            sniff_image_mime("photo.bin", "application/octet-stream", &jpeg).as_deref(),
            Some("image/jpeg")
        );
        assert_eq!(
            sniff_image_mime("shot.PNG", "", &tiny_png()).as_deref(),
            Some("image/png")
        );
        assert_eq!(sniff_image_mime("notes.txt", "text/plain", b"hello"), None);
        assert_eq!(
            sniff_image_mime("x", "image/jpg", b"not-a-picture").as_deref(),
            Some("image/jpeg")
        );
    }

    #[test]
    fn attach_octet_stream_jpeg_is_image_and_strips_exif() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("diary");
        let mut vault = OpenVault::create(&dir, "only-for-automated-test", fast_kdf()).unwrap();
        // A tiny JPEG with an APP1 Exif marker after SOI, even if the payload is not a full EXIF block.
        let original = jpeg_with_exif_marker();
        assert!(original.starts_with(b"\xff\xd8\xff"));
        assert!(contains_slice(&original, b"Exif"));
        // Must still be a readable photo, otherwise it would be kept as a regular file.
        image::load_from_memory(&original).expect("fixture should remain a readable JPEG");

        let (bytes, mime, _ext, kind) = prepare_incoming_attachment(
            "窗边.bin",
            "application/octet-stream",
            original.clone(),
            true,
        )
        .unwrap();
        assert_eq!(kind, "image");
        assert_eq!(mime, "image/jpeg");
        assert!(bytes.starts_with(b"\xff\xd8\xff"));
        assert!(!contains_slice(&bytes, b"Exif"), "location metadata should be stripped");

        let meta = vault
            .attach("2026-11-30", "窗边.bin", &mime, &bytes, kind)
            .unwrap();
        assert_eq!(meta.kind, "image");
        let hits = folder_contains_plaintext(&dir, &[b"Exif", original.as_slice()]);
        assert!(hits.is_empty(), "plaintext photo leaked in {hits:?}");
        let soi_hits = {
            let mut n = 0usize;
            for entry in std::fs::read_dir(dir.join("attachments")).unwrap().flatten() {
                let data = std::fs::read(entry.path()).unwrap();
                if data.starts_with(b"\xff\xd8\xff") {
                    n += 1;
                }
            }
            n
        };
        assert_eq!(soi_hits, 0, "openable JPEG left in attachments");
        let (_m, stored) = vault.read_attachment(&meta.id).unwrap();
        assert!(!contains_slice(&stored, b"Exif"));
    }

    fn jpeg_with_exif_marker() -> Vec<u8> {
        let jpeg = tiny_jpeg();
        let payload = b"Exif\x00\x00TEST";
        let mut app1 = vec![0xff, 0xe1];
        let len = (payload.len() + 2) as u16;
        app1.extend_from_slice(&len.to_be_bytes());
        app1.extend_from_slice(payload);
        let mut out = Vec::with_capacity(jpeg.len() + app1.len());
        out.extend_from_slice(&jpeg[..2]);
        out.extend_from_slice(&app1);
        out.extend_from_slice(&jpeg[2..]);
        out
    }

    fn tiny_jpeg() -> Vec<u8> {
        let img = image::RgbImage::from_pixel(8, 8, image::Rgb([200, 210, 180]));
        let mut buf = Vec::new();
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Jpeg)
            .unwrap();
        buf
    }

    fn tiny_png() -> Vec<u8> {
        // 1x1 opaque PNG
        let img = image::RgbaImage::from_pixel(1, 1, image::Rgba([10, 20, 30, 255]));
        let mut buf = Vec::new();
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png)
            .unwrap();
        buf
    }
}
