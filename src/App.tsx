
import { useCallback, useEffect, useRef, useState } from "react";
import { MissingScreen, SetupScreen, UnlockScreen } from "./components/AuthScreens";
import { CalendarPane } from "./components/CalendarPane";
import { DayList } from "./components/DayList";
import { Dialog } from "./components/Dialog";
import { EditorPane } from "./components/EditorPane";
import { IconCalendar, IconList, IconSearch, IconSettings } from "./components/Icons";
import { SearchPanel } from "./components/SearchPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import {
  addAttachment,
  applyRestore,
  bootState,
  checkFolder,
  getAttachment,
  inspectBackup,
  openExisting,
  pickFolder,
  pickOpenFile,
  prepareRestore,
  removeAttachment,
  runtimeInfo,
  saveDraft,
  saveEntry,
  setupDiary,
  unlockDiary,
  updateSettings,
  writeScheduledBackup,
} from "./lib/api";
import { isBackupDue, isFutureKey, lastYearKey, parseDateKey, todayKey } from "./lib/dates";
import {
  mergeImportedEntry,
  rewriteImportedImages,
  type ImportConflictMode,
  type ImportedDraft,
} from "./lib/importDiary";
import {
  CLOSE_SAVE_TIMEOUT_MS,
  fieldsFromEntry,
  mergeFlushSuccess,
  persistableSnapshot,
  shouldFlushBeforeLeave,
  withTimeout,
  type SaveFields,
} from "./lib/saveLifecycle";
import { bytesToBlobUrl, invokeError, openingLine, persistableHtml, sniffImageMime } from "./lib/text";
import {
  DEFAULT_SETTINGS,
  emptyEntry,
  isEntryWritten,
  type Attachment,
  type Entry,
  type RuntimeInfo,
  type SaveStatus,
  type SessionInfo,
  type Settings,
} from "./lib/types";

type Phase = "boot" | "setup" | "locked" | "missing" | "open";
type Panel = "search" | "list" | "settings" | null;

function applyAppearance(settings: Settings) {
  const root = document.documentElement;
  const resolved =
    settings.theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : settings.theme;
  root.dataset.theme = resolved;
  const osReduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  root.classList.toggle("reduce-motion", settings.reduceMotion || osReduce);
  document.title = "日记簿";
}

export default function App() {
  const [phase, setPhase] = useState<Phase>("boot");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [dataDir, setDataDir] = useState("");
  const [cloudWarning, setCloudWarning] = useState<string | null>(null);
  const [today, setToday] = useState(todayKey);
  const [selected, setSelected] = useState(todayKey);
  const [cal, setCal] = useState(() => {
    const d = parseDateKey(todayKey());
    return { year: d.getFullYear(), month0: d.getMonth() };
  });
  const [panel, setPanel] = useState<Panel>(null);
  const [calOpen, setCalOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [bodyNonce, setBodyNonce] = useState(0);
  const [highlightQuery, setHighlightQuery] = useState("");
  const [bootError, setBootError] = useState("");
  const [runtime, setRuntime] = useState<RuntimeInfo>({ devBuild: true, defaultBackupDir: "" });

  const [pendingExisting, setPendingExisting] = useState<string | null>(null);
  const [existingPw, setExistingPw] = useState("");
  const [existingErr, setExistingErr] = useState("");

  const [restorePath, setRestorePath] = useState<string | null>(null);
  const [restorePw, setRestorePw] = useState("");
  const [restoreErr, setRestoreErr] = useState("");
  const [restoreDir, setRestoreDir] = useState("");

  const entriesRef = useRef(entries);
  const selectedRef = useRef(selected);
  const composingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const periodicRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const previewRef = useRef(previewUrls);
  const settingsRef = useRef(settings);
  const saveStatusRef = useRef(saveStatus);
  const lastCommittedRef = useRef<SaveFields | null>(null);
  const flushTailsRef = useRef<Record<string, Promise<void>>>({});
  entriesRef.current = entries;
  selectedRef.current = selected;
  previewRef.current = previewUrls;
  settingsRef.current = settings;
  saveStatusRef.current = saveStatus;

  useEffect(() => {
    void (async () => {
      try {
        const boot = await bootState();
        try {
          setRuntime(await runtimeInfo());
        } catch {
          // keep conservative defaults
        }
        setSettings({ ...DEFAULT_SETTINGS, ...boot.appearance });
        applyAppearance({ ...DEFAULT_SETTINGS, ...boot.appearance });
        if (boot.dataDir) setDataDir(boot.dataDir);
        setCloudWarning(boot.cloudWarning);
        setPhase(boot.status);
      } catch (err) {
        setBootError(invokeError(err));
        setPhase("setup");
      }
    })();
  }, []);

  useEffect(() => {
    applyAppearance(settings);
  }, [settings]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => applyAppearance(settings);
    media.addEventListener("change", onChange);
    motion.addEventListener("change", onChange);
    return () => {
      media.removeEventListener("change", onChange);
      motion.removeEventListener("change", onChange);
    };
  }, [settings]);

  const openSession = useCallback((session: SessionInfo) => {
    setSettings({ ...DEFAULT_SETTINGS, ...session.settings });
    settingsRef.current = { ...DEFAULT_SETTINGS, ...session.settings };
    setEntries(session.entries ?? {});
    setDataDir(session.dataDir);
    const t = session.today || todayKey();
    setToday(t);
    selectedRef.current = t;
    setSelected(t);
    const d = parseDateKey(t);
    setCal({ year: d.getFullYear(), month0: d.getMonth() });
    const todayEntry = session.entries?.[t];
    lastCommittedRef.current = todayEntry
      ? fieldsFromEntry(todayEntry)
      : { date: t, title: "", html: "", weather: "" };
    dirtyRef.current = false;
    setSaveStatus("idle");
    setPhase("open");
    setPanel(null);
    applyAppearance(session.settings);
    void hydratePreviews(session.entries ?? {});
  }, []);

  async function hydratePreviews(all: Record<string, Entry>, extra?: Record<string, string>) {
    const next: Record<string, string> = { ...(extra ?? {}) };
    for (const entry of Object.values(all)) {
      for (const att of entry.attachments) {
        if (att.kind !== "image") continue;
        if (next[att.id] || previewRef.current[att.id]) {
          next[att.id] = next[att.id] ?? previewRef.current[att.id];
          continue;
        }
        try {
          const got = await getAttachment(att.id);
          next[att.id] = bytesToBlobUrl(got.data, got.meta.mime);
        } catch {
          // ignore a single missing preview
        }
      }
    }
    // revoke unused
    for (const [id, url] of Object.entries(previewRef.current)) {
      if (!next[id]) URL.revokeObjectURL(url);
    }
    setPreviewUrls(next);
  }

  const snapshotOf = useCallback((date: string): SaveFields => {
    const current = entriesRef.current[date];
    const live = {
      date,
      title: current?.title ?? "",
      html: current?.html ?? "",
      weather: current?.weather ?? "",
    };
    return persistableSnapshot({
      composing: composingRef.current && selectedRef.current === date,
      live,
      committed: lastCommittedRef.current,
    });
  }, []);

  const writeDraftFor = useCallback(
    (date: string) => {
      const snap = snapshotOf(date);
      void saveDraft(date, snap.title, persistableHtml(snap.html), snap.weather);
    },
    [snapshotOf],
  );

  const writeDraft = useCallback(() => {
    writeDraftFor(selectedRef.current);
  }, [writeDraftFor]);

  const flushOnce = useCallback(
    async (date: string) => {
      if (timerRef.current && selectedRef.current === date) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      for (;;) {
        const started = snapshotOf(date);
        const existing = entriesRef.current[date];
        const worthSaving = isEntryWritten({
          ...(existing ?? emptyEntry(date)),
          ...started,
        });
        if (!existing && !worthSaving) {
          if (selectedRef.current === date) {
            dirtyRef.current = false;
            setSaveStatus("idle");
          }
          return;
        }
        if (selectedRef.current === date) setSaveStatus("saving");
        try {
          const saved = await saveEntry(date, started.title, persistableHtml(started.html), started.weather);
          const latestFields = snapshotOf(date);
          const latestEntry = {
            ...(entriesRef.current[date] ?? emptyEntry(date)),
            ...latestFields,
          };
          const merged = mergeFlushSuccess({ started, latest: latestEntry, saved });
          setEntries((prev) => {
            const base = { ...prev, ...entriesRef.current };
            const next = { ...base };
            if (!merged.dirty && !isEntryWritten(merged.entry)) delete next[date];
            else next[date] = merged.entry;
            entriesRef.current = next;
            return next;
          });
          if (merged.dirty) {
            writeDraftFor(date);
            if (selectedRef.current === date) {
              dirtyRef.current = true;
              setSaveStatus("dirty");
            }
            continue;
          }
          if (selectedRef.current === date) {
            dirtyRef.current = false;
            lastCommittedRef.current = fieldsFromEntry(merged.entry);
            setSaveStatus(isEntryWritten(merged.entry) ? "saved" : "idle");
          }
          return;
        } catch {
          writeDraftFor(date);
          if (selectedRef.current === date) {
            dirtyRef.current = true;
            setSaveStatus("error");
          }
          return;
        }
      }
    },
    [snapshotOf, writeDraftFor],
  );

  const flushOnceRef = useRef(flushOnce);
  flushOnceRef.current = flushOnce;

  const flush = useCallback((date: string) => {
    const prev = flushTailsRef.current[date] ?? Promise.resolve();
    const next = prev.then(
      () => flushOnceRef.current(date),
      () => flushOnceRef.current(date),
    );
    flushTailsRef.current[date] = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }, []);

  const scheduleFlush = useCallback(() => {
    if (composingRef.current) return;
    writeDraft();
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void flush(selectedRef.current);
    }, 1000);
  }, [flush, writeDraft]);

  const persistLeavingDay = useCallback(() => {
    const leaving = selectedRef.current;
    if (composingRef.current) {
      const committed = lastCommittedRef.current;
      if (committed && committed.date === leaving) {
        const cur = entriesRef.current[leaving];
        if (cur) {
          const nextEntries = {
            ...entriesRef.current,
            [leaving]: {
              ...cur,
              title: committed.title,
              html: committed.html,
              weather: committed.weather,
            },
          };
          entriesRef.current = nextEntries;
          setEntries(nextEntries);
        }
      }
      composingRef.current = false;
    }
    const timerPending = timerRef.current != null;
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const dirty = dirtyRef.current;
    dirtyRef.current = false;
    if (shouldFlushBeforeLeave({ dirty, timerPending })) {
      return flush(leaving);
    }
    return Promise.resolve();
  }, [flush]);

  const runScheduledBackup = useCallback(async (manual: boolean) => {
    const current = settingsRef.current;
    if (!manual) {
      if (!current.scheduledBackupEnabled) return;
      if (composingRef.current) return;
      if (dirtyRef.current || saveStatusRef.current === "saving") return;
      if (timerRef.current) return;
      if (!isBackupDue(current.lastBackupAt, current.scheduledBackupInterval)) return;
    }
    try {
      const saved = await writeScheduledBackup(current.scheduledBackupFolder || runtime.defaultBackupDir || null);
      const next = { ...DEFAULT_SETTINGS, ...saved };
      settingsRef.current = next;
      setSettings(next);
    } catch {
      const next = {
        ...current,
        lastBackupError: current.scheduledBackupFolder.trim()
          ? "上次没能把备份复制到指定的位置。"
          : "上次没能把备份复制到指定的位置。请先选定一个文件夹。",
      };
      settingsRef.current = next;
      setSettings(next);
    }
  }, [runtime.defaultBackupDir]);

  useEffect(() => {
    periodicRef.current = window.setInterval(() => {
      if (dirtyRef.current && !composingRef.current) {
        if (timerRef.current) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        void flush(selectedRef.current);
      }
    }, 10000);
    return () => {
      if (periodicRef.current) window.clearInterval(periodicRef.current);
    };
  }, [flush]);

  useEffect(() => {
    if (phase !== "open") return;
    const tick = () => {
      void runScheduledBackup(false);
    };
    tick();
    const id = window.setInterval(tick, 20000);
    return () => window.clearInterval(id);
  }, [phase, runScheduledBackup]);

  const patchEntry = useCallback(
    (patch: Partial<Entry>) => {
      const date = selectedRef.current;
      const base = entriesRef.current[date] ?? emptyEntry(date);
      const nextEntry = { ...base, ...patch, date };
      const next = { ...entriesRef.current, [date]: nextEntry };
      entriesRef.current = next;
      setEntries(next);
      if (!composingRef.current) {
        lastCommittedRef.current = fieldsFromEntry(nextEntry);
      }
      setSaveStatus("dirty");
      dirtyRef.current = true;
      scheduleFlush();
    },
    [scheduleFlush],
  );

  const goToDate = useCallback(
    (nextDate: string, currentToday = today, query?: string) => {
      if (isFutureKey(nextDate, currentToday)) return;
      if (selectedRef.current !== nextDate) {
        void persistLeavingDay();
      }
      selectedRef.current = nextDate;
      setSelected(nextDate);
      const d = parseDateKey(nextDate);
      setCal({ year: d.getFullYear(), month0: d.getMonth() });
      setCalOpen(false);
      setHighlightQuery(query ?? "");
      const existing = entriesRef.current[nextDate];
      lastCommittedRef.current = existing
        ? fieldsFromEntry(existing)
        : { date: nextDate, title: "", html: "", weather: "" };
      setSaveStatus(existing && isEntryWritten(existing) ? "saved" : "idle");
    },
    [persistLeavingDay, today],
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      const t = todayKey();
      setToday((prev) => {
        if (prev !== t && selectedRef.current === prev) {
          void persistLeavingDay();
          selectedRef.current = t;
          setSelected(t);
          const d = parseDateKey(t);
          setCal({ year: d.getFullYear(), month0: d.getMonth() });
          const existing = entriesRef.current[t];
          lastCommittedRef.current = existing
            ? fieldsFromEntry(existing)
            : { date: t, title: "", html: "", weather: "" };
        }
        return t;
      });
    }, 15000);
    return () => window.clearInterval(id);
  }, [persistLeavingDay]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (timerRef.current) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        setSaveStatus("saving");
        void flush(selectedRef.current);
      }
      if (event.key === "Escape") {
        setPanel(null);
        setCalOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flush]);

  useEffect(() => {
    if (phase !== "open") return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const unlistenFn = await getCurrentWindow().onCloseRequested(async () => {
          // Do not call preventDefault: after this listener finishes, the window must close.
          if (timerRef.current) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
          }
          try {
            writeDraft();
          } catch {
            // Draft is best-effort; closing must not depend on it.
          }
          try {
            await withTimeout(persistLeavingDay(), CLOSE_SAVE_TIMEOUT_MS);
          } catch {
            // Save failed or timed out; still let the window close.
          }
        });
        if (cancelled) unlistenFn();
        else unlisten = unlistenFn;
      } catch {
        // Browser preview of the Vite page has no desktop window hook.
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [phase, persistLeavingDay]);

  async function handleSetup(password: string, dir: string) {
    const session = await setupDiary(password, dir);
    openSession(session);
  }

  async function handleUnlock(password: string): Promise<boolean> {
    try {
      const session = await unlockDiary(password);
      openSession(session);
      return true;
    } catch (err) {
      const msg = invokeError(err);
      if (msg.includes("密码不对")) return false;
      throw err;
    }
  }

  async function startOpenExisting(hintDir?: string) {
    try {
      const picked = await pickFolder("选择已有日记所在的文件夹");
      const dir = picked || hintDir || "";
      if (!dir) return;
      const info = await checkFolder(dir);
      if (!info.hasVault) {
        setExistingErr("这里没有找到日记。");
        setPendingExisting(dir);
        return;
      }
      setPendingExisting(dir);
      setExistingPw("");
      setExistingErr("");
    } catch (err) {
      setExistingErr(invokeError(err));
    }
  }

  async function confirmOpenExisting() {
    if (!pendingExisting) return;
    try {
      const session = await openExisting(pendingExisting, existingPw);
      setPendingExisting(null);
      setExistingPw("");
      openSession(session);
    } catch (err) {
      setExistingErr(invokeError(err));
    }
  }

  async function startRestore() {
    setRestoreErr("");
    try {
      const path = await pickOpenFile("选择要恢复的备份");
      if (!path) return;
      const ok = await inspectBackup(path);
      if (!ok) {
        setRestoreErr("这份文件不像是日记簿的备份。");
        return;
      }
      setRestorePath(path);
      setRestorePw("");
      setRestoreDir(dataDir || (await import("./lib/api").then((m) => m.getDefaultDataDir()).catch(() => "")));
    } catch (err) {
      setRestoreErr(invokeError(err));
    }
  }

  async function confirmFreshRestore() {
    if (!restorePath) return;
    setRestoreErr("");
    try {
      await prepareRestore(restorePath, restorePw);
      const dir = restoreDir.trim();
      const session = await applyRestore(restorePath, restorePw, [], dir || null);
      setRestorePath(null);
      setRestorePw("");
      openSession(session);
    } catch (err) {
      setRestoreErr(invokeError(err));
    }
  }

  async function handleRemoveAttachment(att: Attachment) {
    const date = selectedRef.current;
    const saved = await removeAttachment(date, att.id);
    setEntries((prev) => {
      const current = prev[date];
      const merged = {
        ...saved,
        html: current?.html ?? saved.html,
        title: current?.title ?? saved.title,
        weather: current?.weather ?? saved.weather,
      };
      const next = { ...prev, [date]: merged };
      if (!isEntryWritten(merged)) delete next[date];
      entriesRef.current = next;
      return next;
    });
    setPreviewUrls((prev) => {
      const next = { ...prev };
      if (next[att.id]) {
        URL.revokeObjectURL(next[att.id]);
        delete next[att.id];
      }
      return next;
    });
  }


  async function applyImportedDrafts(drafts: ImportedDraft[], mode: ImportConflictMode) {
    if (dirtyRef.current) {
      await flush(selectedRef.current);
    }
    const result = { added: 0, skipped: 0, replaced: 0, kept: 0 };
    const next = { ...entriesRef.current };
    const extraPreviews: Record<string, string> = {};
    for (const draft of drafts) {
      const current = next[draft.date];
      const written = isEntryWritten(current);
      if (written && mode === "skip") {
        result.skipped += 1;
        continue;
      }
      const merged = mergeImportedEntry(current, draft, written ? mode : "replace");
      if (!merged) {
        result.skipped += 1;
        continue;
      }
      if (written && mode === "replace") result.replaced += 1;
      else if (written && mode === "keep") result.kept += 1;
      else result.added += 1;

      if (written && mode === "replace") {
        for (const att of current.attachments ?? []) {
          try {
            await removeAttachment(draft.date, att.id);
          } catch {
            // keep going with the rest
          }
        }
      }

      let html = merged.html;
      const title = merged.title;
      const weather = merged.weather;
      let saved = await saveEntry(draft.date, title, persistableHtml(html), weather);
      const have = new Set((written && mode === "keep" ? (current.attachments ?? []) : []).map((att) => att.name));
      const incoming = draft.attachments.filter((att) => att.data && att.data.byteLength && !have.has(att.name));
      const rewritten: { id: string; name: string; src: string; exportName?: string; href?: string }[] = [];
      for (const file of incoming) {
        const data = file.data;
        if (!data) continue;
        const mime = sniffImageMime(file.name, data, file.mime) || file.mime || "application/octet-stream";
        const added = await addAttachment(draft.date, file.name, mime, data);
        if (added.meta.kind === "image") {
          const preview = added.preview ? new Uint8Array(added.preview) : data;
          const url = bytesToBlobUrl(preview, added.meta.mime || "image/jpeg");
          extraPreviews[added.meta.id] = url;
          rewritten.push({
            id: added.meta.id,
            name: file.name,
            src: url,
            exportName: file.exportName,
            href: file.href,
          });
        }
      }
      if (rewritten.length) {
        html = rewriteImportedImages(html, rewritten);
        saved = await saveEntry(draft.date, title, persistableHtml(html), weather);
      } else {
        saved = { ...saved, html, title, weather };
      }
      next[draft.date] = saved;
    }
    entriesRef.current = next;
    setEntries(next);
    void hydratePreviews(next, extraPreviews);
    dirtyRef.current = false;
    setSaveStatus(isEntryWritten(next[selectedRef.current]) ? "saved" : "idle");
    setBodyNonce((n) => n + 1);
    return result;
  }

  if (phase === "boot") {
    return <div className="lock-screen" />;
  }

  if (phase === "setup") {
    return (
      <>
        <SetupScreen
          defaultDir={dataDir}
          cloudWarning={cloudWarning}
          onSubmit={handleSetup}
          onOpenExisting={(dir) => void startOpenExisting(dir)}
          onRestore={() => void startRestore()}
        />
        {bootError ? <p className="lock-error" style={{ textAlign: "center" }}>{bootError}</p> : null}
        {restoreDialog()}
        {existingDialog()}
      </>
    );
  }

  if (phase === "locked") {
    return (
      <>
        <UnlockScreen
          dataDir={dataDir}
          onSubmit={handleUnlock}
          onRelocate={() => void startOpenExisting(dataDir)}
          onRestore={() => void startRestore()}
        />
        {restoreDialog()}
        {existingDialog()}
      </>
    );
  }

  if (phase === "missing") {
    return (
      <>
        <MissingScreen
          dataDir={dataDir}
          onLocate={() => void startOpenExisting(dataDir)}
          onRestore={() => void startRestore()}
          onFresh={() => setPhase("setup")}
        />
        {restoreDialog()}
        {existingDialog()}
      </>
    );
  }

  const entry = entries[selected] ?? emptyEntry(selected);

  return (
    <div className="app">
      <header className="app-header">
        <button type="button" className="header-btn cal-toggle" onClick={() => setCalOpen((v) => !v)}>
          <IconCalendar />
          日历
        </button>
        <div className="brand">日记簿</div>
        <div className="header-actions">
          <button
            type="button"
            className={`header-btn${panel === "search" ? " is-on" : ""}`}
            onClick={() => setPanel((p) => (p === "search" ? null : "search"))}
          >
            <IconSearch />
            搜索
          </button>
          <button
            type="button"
            className={`header-btn${panel === "list" ? " is-on" : ""}`}
            onClick={() => setPanel((p) => (p === "list" ? null : "list"))}
          >
            <IconList />
            篇目
          </button>
          <button
            type="button"
            className={`header-btn${panel === "settings" ? " is-on" : ""}`}
            onClick={() => setPanel((p) => (p === "settings" ? null : "settings"))}
          >
            <IconSettings />
            设置
          </button>
        </div>
      </header>

      <div className="app-body">
        {calOpen ? (
          <button type="button" className="calendar-backdrop" aria-label="关闭日历" onClick={() => setCalOpen(false)} />
        ) : null}
        <CalendarPane
          open={calOpen}
          year={cal.year}
          month0={cal.month0}
          selected={selected}
          today={today}
          entries={entries}
          onMonthChange={(year, month0) => setCal({ year, month0 })}
          onSelect={(date) => goToDate(date)}
        />
        <EditorPane
          date={selected}
          today={today}
          entry={entry}
          previewUrls={previewUrls}
          settings={settings}
          saveStatus={saveStatus}
          highlightQuery={highlightQuery}
          bodyNonce={bodyNonce}
          lastYearHint={(() => {
            if (!settings.showOnThisDay) return null;
            const prev = lastYearKey(selected);
            if (!prev) return null;
            const past = entries[prev];
            if (!isEntryWritten(past)) return null;
            return { date: prev, opening: openingLine(past.html, 22) };
          })()}
          onOpenLastYear={() => {
            const prev = lastYearKey(selected);
            if (prev) goToDate(prev);
          }}
          onPatch={patchEntry}
          onComposition={(value) => {
            if (value) {
              const date = selectedRef.current;
              const current = entriesRef.current[date] ?? emptyEntry(date);
              if (lastCommittedRef.current?.date !== date) {
                lastCommittedRef.current = fieldsFromEntry(current);
              }
              composingRef.current = true;
              return;
            }
            composingRef.current = false;
            const current = entriesRef.current[selectedRef.current];
            if (current) lastCommittedRef.current = fieldsFromEntry(current);
            if (dirtyRef.current) scheduleFlush();
          }}
          onAttachmentAdded={(date, att, preview) => {
            setEntries((prev) => {
              const base = prev[date] ?? emptyEntry(date);
              const next = {
                ...prev,
                [date]: { ...base, attachments: [...base.attachments, att] },
              };
              entriesRef.current = next;
              return next;
            });
            if (preview) {
              const url = bytesToBlobUrl(preview, att.mime);
              setPreviewUrls((prev) => ({ ...prev, [att.id]: url }));
            }
            setSaveStatus("saved");
            dirtyRef.current = true;
            scheduleFlush();
          }}
          onRemoveAttachment={handleRemoveAttachment}
        />
        {panel === "search" ? (
          <SearchPanel
            entries={entries}
            onJump={(date, query) => {
              goToDate(date, today, query);
              setPanel(null);
            }}
            onClose={() => setPanel(null)}
          />
        ) : null}
        {panel === "list" ? (
          <DayList
            entries={entries}
            onJump={(date) => {
              goToDate(date);
              setPanel(null);
            }}
            onClose={() => setPanel(null)}
          />
        ) : null}
        {panel === "settings" ? (
          <SettingsPanel
            settings={settings}
            dataDir={dataDir}
            entries={entries}
            runtime={runtime}
            onSettings={async (patch) => {
              const next = { ...settings, ...patch };
              setSettings(next);
              settingsRef.current = next;
              applyAppearance(next);
              try {
                const saved = await updateSettings(next);
                const merged = { ...DEFAULT_SETTINGS, ...saved };
                setSettings(merged);
                settingsRef.current = merged;
              } catch {
                // keep local
              }
            }}
            onBackupNow={() => {
              void runScheduledBackup(true);
            }}
            onSession={(session) => {
              openSession(session);
            }}
            onDataDir={setDataDir}
            onImportDrafts={applyImportedDrafts}
            onClose={() => setPanel(null)}
          />
        ) : null}
      </div>
    </div>
  );

  function restoreDialog() {
    if (!restorePath) {
      if (!restoreErr) return null;
      return (
        <Dialog title="无法恢复" confirmLabel="知道了" cancelLabel="关闭" onCancel={() => setRestoreErr("")} onConfirm={() => setRestoreErr("")}>
          <p>{restoreErr}</p>
        </Dialog>
      );
    }
    return (
      <Dialog
        title="从备份恢复"
        confirmLabel="恢复"
        onCancel={() => {
          setRestorePath(null);
          setRestorePw("");
          setRestoreErr("");
        }}
        onConfirm={() => void confirmFreshRestore()}
      >
        <p>请输入这份备份当时使用的密码。密码不对，打不开这份备份。</p>
        {phase !== "open" ? (
          <div className="field">
            <label>恢复到这个位置</label>
            <div className="path-box">{restoreDir || "尚未选择"}</div>
            <div className="btn-row">
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void pickFolder("选择恢复到的位置").then((p) => {
                    if (p) setRestoreDir(p);
                  })
                }
              >
                更换位置
              </button>
            </div>
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="boot-restore-pw">备份密码</label>
          <input id="boot-restore-pw" type="password" value={restorePw} onChange={(e) => setRestorePw(e.target.value)} autoFocus />
        </div>
        {restoreErr ? <div className="error">{restoreErr}</div> : null}
      </Dialog>
    );
  }

  function existingDialog() {
    if (!pendingExisting) return null;
    return (
      <Dialog
        title="打开已有的日记"
        confirmLabel="打开"
        onCancel={() => {
          setPendingExisting(null);
          setExistingPw("");
          setExistingErr("");
        }}
        onConfirm={() => void confirmOpenExisting()}
      >
        <p>请输入这本日记的密码。</p>
        <div className="path-box">{pendingExisting}</div>
        <div className="field">
          <label htmlFor="existing-pw">密码</label>
          <input id="existing-pw" type="password" value={existingPw} onChange={(e) => setExistingPw(e.target.value)} autoFocus />
        </div>
        {existingErr ? <div className="error">{existingErr}</div> : null}
      </Dialog>
    );
  }
}

