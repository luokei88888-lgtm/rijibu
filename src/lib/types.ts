export type ThemeMode = "light" | "dark" | "system";
export type FontSize = "small" | "medium" | "large";
export type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error";

export type Attachment = {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: "image" | "file";
  previewUrl?: string;
};

export type BackupInterval = "1" | "3" | "7";

export type LastYearHint = {
  date: string;
  opening: string;
};

export type Entry = {
  date: string;
  title: string;
  html: string;
  weather: string;
  createdAt: string | null;
  updatedAt: string | null;
  attachments: Attachment[];
};

export type Settings = {
  theme: ThemeMode;
  fontSize: FontSize;
  reduceMotion: boolean;
  showWordCount: boolean;
  stripPhotoLocation: boolean;
  showLunar: boolean;
  showOnThisDay: boolean;
  autoStart: boolean;
  scheduledBackupEnabled: boolean;
  scheduledBackupInterval: BackupInterval;
  scheduledBackupFolder: string;
  lastBackupAt: string | null;
  lastBackupError: string | null;
};

export const DEFAULT_SETTINGS: Settings = {
  theme: "light",
  fontSize: "medium",
  reduceMotion: false,
  showWordCount: true,
  stripPhotoLocation: true,
  showLunar: false,
  showOnThisDay: true,
  autoStart: false,
  scheduledBackupEnabled: false,
  scheduledBackupInterval: "7",
  scheduledBackupFolder: "",
  lastBackupAt: null,
  lastBackupError: null,
};

export function emptyEntry(date: string): Entry {
  return {
    date,
    title: "",
    html: "",
    weather: "",
    createdAt: null,
    updatedAt: null,
    attachments: [],
  };
}

export function isEntryWritten(entry: Entry | undefined): boolean {
  if (!entry) return false;
  const text = entry.html
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .trim();
  return Boolean(entry.title.trim() || text || (entry.weather ?? "").trim() || entry.attachments.length);
}

export type RuntimeInfo = {
  devBuild: boolean;
  defaultBackupDir: string;
};

export type BootInfo = {
  status: "setup" | "locked" | "missing";
  dataDir: string | null;
  appearance: Settings;
  cloudWarning: string | null;
};

export type SessionInfo = {
  dataDir: string;
  today: string;
  settings: Settings;
  entries: Record<string, Entry>;
};

export type FolderInfo = {
  path: string;
  exists: boolean;
  hasVault: boolean;
  cloudWarning: string | null;
};

export type ConflictItem = {
  date: string;
  currentTitle: string;
  incomingTitle: string;
};

export type RestorePreview = {
  dates: string[];
  conflicts: ConflictItem[];
};
