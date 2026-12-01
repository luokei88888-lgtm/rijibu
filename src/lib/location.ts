const CLOUD_KEYS = [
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

export const CLOUD_FOLDER_WARNING =
  "这个文件夹可能会被网盘同步。日记仍然加密，但请留意同步是否完整。";

export function isCloudFolder(path: string): boolean {
  const text = path.toLowerCase();
  return CLOUD_KEYS.some((key) => text.includes(key.toLowerCase()));
}

export function cloudWarningFor(path: string): string | null {
  return isCloudFolder(path) ? CLOUD_FOLDER_WARNING : null;
}
