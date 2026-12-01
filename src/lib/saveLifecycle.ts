import type { Entry, SaveStatus } from "./types";

export type SaveFields = {
  date: string;
  title: string;
  html: string;
  weather: string;
};

export function fieldsFromEntry(entry: { date: string; title: string; html: string; weather?: string }): SaveFields {
  return {
    date: entry.date,
    title: entry.title ?? "",
    html: entry.html ?? "",
    weather: entry.weather ?? "",
  };
}

export function fieldsDiffer(a: SaveFields, b: SaveFields): boolean {
  return a.title !== b.title || a.html !== b.html || a.weather !== b.weather;
}

/** While IME is composing, persist the last committed text, not the in-progress mark. */
export function persistableSnapshot(args: {
  composing: boolean;
  live: SaveFields;
  committed: SaveFields | null;
}): SaveFields {
  if (args.composing && args.committed && args.committed.date === args.live.date) {
    return args.committed;
  }
  return args.live;
}

/** Leaving a day must save if anything is unsaved, not only when the 1s timer is running. */
export function shouldFlushBeforeLeave(state: { dirty: boolean; timerPending: boolean }): boolean {
  return state.dirty || state.timerPending;
}

/**
 * A finished save must not overwrite text typed while it was in flight,
 * and must not clear the dirty flag if the in-memory text has moved on.
 */
export function mergeFlushSuccess(args: {
  started: SaveFields;
  latest: Entry;
  saved: Entry;
}): { entry: Entry; dirty: boolean } {
  const latestFields = fieldsFromEntry(args.latest);
  if (fieldsDiffer(args.started, latestFields)) {
    return {
      entry: {
        ...args.latest,
        createdAt: args.latest.createdAt ?? args.saved.createdAt,
        updatedAt: args.latest.updatedAt ?? args.saved.updatedAt,
      },
      dirty: true,
    };
  }
  return { entry: args.saved, dirty: false };
}

export function saveStatusLabel(status: SaveStatus): string {
  if (status === "saving" || status === "dirty") return "正在保存";
  if (status === "saved") return "已保存";
  if (status === "error") return "没能保存";
  return "";
}

export function saveStatusClass(status: SaveStatus): string {
  if (status === "saved") return "save-ok";
  if (status === "error") return "save-err";
  if (status === "saving" || status === "dirty") return "save-busy";
  return "";
}

/** Tauri waits for the close listener to finish; a hung save must not block exit. */
export const CLOSE_SAVE_TIMEOUT_MS = 2000;

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve("timeout"), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

