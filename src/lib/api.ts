import { invoke } from "@tauri-apps/api/core";
import type {
  Attachment,
  BootInfo,
  Entry,
  FolderInfo,
  RestorePreview,
  RuntimeInfo,
  SessionInfo,
  Settings,
} from "./types";

export async function bootState(): Promise<BootInfo> {
  return invoke("boot_state");
}

export async function getDefaultDataDir(): Promise<string> {
  return invoke("get_default_data_dir");
}

export async function checkFolder(path: string): Promise<FolderInfo> {
  return invoke("check_folder", { path });
}

export async function pickFolder(title?: string): Promise<string | null> {
  return invoke("pick_folder", { title: title ?? null });
}

export async function pickOpenFile(title?: string): Promise<string | null> {
  return invoke("pick_open_file", { title: title ?? null });
}

export async function setupDiary(password: string, dataDir: string): Promise<SessionInfo> {
  return invoke("setup_diary", { password, dataDir });
}

export async function unlockDiary(password: string): Promise<SessionInfo> {
  return invoke("unlock_diary", { password });
}

export async function openExisting(dataDir: string, password: string): Promise<SessionInfo> {
  return invoke("open_existing", { dataDir, password });
}

export async function saveEntry(date: string, title: string, html: string, weather?: string): Promise<Entry> {
  return invoke("save_entry", { date, title, html, weather: weather ?? "" });
}

export async function saveDraft(date: string, title: string, html: string, weather?: string): Promise<void> {
  return invoke("save_draft", { date, title, html, weather: weather ?? "" });
}

export async function addAttachment(
  date: string,
  name: string,
  mime: string,
  data: Uint8Array,
): Promise<{ meta: Attachment; preview: number[] | null }> {
  return invoke("add_attachment", { date, name, mime, data: Array.from(data) });
}

export async function pickAttachFiles(): Promise<string[] | null> {
  return invoke("pick_attach_files");
}

export async function addAttachmentFromPath(
  date: string,
  path: string,
): Promise<{ meta: Attachment; preview: number[] | null }> {
  return invoke("add_attachment_from_path", { date, path });
}

export async function getAttachment(
  id: string,
): Promise<{ meta: Attachment; data: number[] }> {
  return invoke("get_attachment", { id });
}

export async function openAttachment(id: string): Promise<void> {
  return invoke("open_attachment", { id });
}

export async function removeAttachment(date: string, id: string): Promise<Entry> {
  return invoke("remove_attachment", { date, id });
}

export async function updateSettings(settings: Settings): Promise<Settings> {
  return invoke("update_settings", { settings });
}

export async function changePassword(current: string, newPassword: string): Promise<void> {
  return invoke("change_password", { current, newPassword });
}

export async function backupDiary(): Promise<string | null> {
  return invoke("backup_diary");
}

export async function inspectBackup(path: string): Promise<boolean> {
  return invoke("inspect_backup", { path });
}

export async function prepareRestore(path: string, password: string): Promise<RestorePreview> {
  return invoke("prepare_restore", { path, password });
}

export async function applyRestore(
  path: string,
  password: string,
  decisions: { date: string; action: "skip" | "replace" | "keep_both" }[],
  dataDir?: string | null,
): Promise<SessionInfo> {
  return invoke("apply_restore", { path, password, decisions, dataDir: dataDir ?? null });
}

export async function exportDiary(
  kind: "txt" | "md" | "html",
  from?: string,
  to?: string,
): Promise<string | null> {
  return invoke("export_diary", { kind, from: from || null, to: to || null });
}

export async function dataLocation(): Promise<string> {
  return invoke("data_location");
}

export async function changeDataLocation(): Promise<string> {
  return invoke("change_data_location");
}

export async function changeDataLocationTo(path: string): Promise<string> {
  return invoke("change_data_location_to", { path });
}

export async function openDataFolder(): Promise<void> {
  return invoke("open_data_folder");
}

export async function relinkFolder(dataDir: string, password: string): Promise<SessionInfo> {
  return invoke("relink_folder", { dataDir, password });
}

export async function runtimeInfo(): Promise<RuntimeInfo> {
  return invoke("runtime_info");
}

export async function writeScheduledBackup(folder?: string | null): Promise<Settings> {
  return invoke("write_scheduled_backup", { folder: folder ?? null });
}
