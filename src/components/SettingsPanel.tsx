
import { useRef, useState, type FormEvent } from "react";
import {
  applyRestore,
  backupDiary,
  changeDataLocation,
  changeDataLocationTo,
  changePassword,
  checkFolder,
  exportDiary,
  inspectBackup,
  openDataFolder,
  pickFolder,
  pickOpenFile,
  prepareRestore,
} from "../lib/api";
import { formatBackupTime, formatLongDate } from "../lib/dates";
import {
  fillAttachmentData,
  formatConflictDates,
  looksLikeCompleteBackup,
  parseReadableExport,
  summarizeImport,
  type ImportConflictMode,
  type ImportedDraft,
} from "../lib/importDiary";
import { cloudWarningFor } from "../lib/location";
import { invokeError, isMissingInvokeCommand } from "../lib/text";
import type {
  ConflictItem,
  BackupInterval,
  Entry,
  FontSize,
  RuntimeInfo,
  SessionInfo,
  Settings,
  ThemeMode,
} from "../lib/types";
import { DateField } from "./DateField";
import { Dialog } from "./Dialog";
import { IconClose } from "./Icons";

type Props = {
  settings: Settings;
  dataDir: string;
  entries: Record<string, Entry>;
  runtime: RuntimeInfo;
  onSettings: (patch: Partial<Settings>) => Promise<void> | void;
  onSession: (session: SessionInfo) => void;
  onDataDir: (path: string) => void;
  onBackupNow: () => void;
  onImportDrafts: (drafts: ImportedDraft[], mode: ImportConflictMode) => Promise<{ added: number; skipped: number; replaced: number; kept: number }>;
  onClose: () => void;
};

export function SettingsPanel({ settings, dataDir, entries, runtime, onSettings, onSession, onDataDir, onBackupNow, onImportDrafts, onClose }: Props) {
  const [backupBusy, setBackupBusy] = useState(false);

  async function pickBackupFolder() {
    const path = await pickFolder("选择备份文件夹");
    if (path) {
      void onSettings({ scheduledBackupFolder: path });
    }
  }

  async function enableScheduled(enabled: boolean) {
    void onSettings({
      scheduledBackupEnabled: enabled,
      scheduledBackupFolder:
        enabled && !settings.scheduledBackupFolder.trim()
          ? runtime.defaultBackupDir || settings.scheduledBackupFolder
          : settings.scheduledBackupFolder,
    });
  }
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  const [pwMsg, setPwMsg] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [exportWarn, setExportWarn] = useState<null | "txt" | "md" | "html">(null);
  const [exportFrom, setExportFrom] = useState("");
  const [exportTo, setExportTo] = useState("");
  const [restoreErr, setRestoreErr] = useState("");
  const [restorePath, setRestorePath] = useState<string | null>(null);
  const [restorePw, setRestorePw] = useState("");
  const [conflicts, setConflicts] = useState<ConflictItem[] | null>(null);
  const [decisions, setDecisions] = useState<Record<string, "skip" | "replace" | "keep_both">>({});
  const [applyAll, setApplyAll] = useState<"skip" | "replace" | "keep_both" | "">("");
  const [busy, setBusy] = useState("");
  const [locMsg, setLocMsg] = useState("");
  const [locErr, setLocErr] = useState("");
  const [confirmFull, setConfirmFull] = useState(false);
  const [pendingFolder, setPendingFolder] = useState<string | null>(null);
  const [importErr, setImportErr] = useState("");
  const [importMsg, setImportMsg] = useState("");
  const [pendingImport, setPendingImport] = useState<ImportedDraft[] | null>(null);
  const [importConflicts, setImportConflicts] = useState<string[]>([]);
  const importRef = useRef<HTMLInputElement>(null);

  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    setPwMsg("");
    setPwErr("");
    if (newPw.length < 4) {
      setPwErr("新密码请至少设定 4 个字符。");
      return;
    }
    if (newPw !== newPw2) {
      setPwErr("两次输入的新密码不一致。");
      return;
    }
    try {
      await changePassword(currentPw, newPw);
      setCurrentPw("");
      setNewPw("");
      setNewPw2("");
      setPwMsg("密码已更改。请记住新密码：忘了就无法再打开日记。以后打开，只用新密码。");
    } catch (err) {
      setPwErr(invokeError(err));
    }
  }

  async function runExport(kind: "txt" | "md" | "html") {
    setExportWarn(null);
    setBusy("export");
    try {
      await exportDiary(kind, exportFrom, exportTo);
    } catch (err) {
      setRestoreErr(invokeError(err));
    } finally {
      setBusy("");
    }
  }

  async function runBackup() {
    setBusy("backup");
    setRestoreErr("");
    try {
      await backupDiary();
    } catch (err) {
      setRestoreErr(invokeError(err));
    } finally {
      setBusy("");
    }
  }

  async function pickRestore() {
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
      setConflicts(null);
    } catch (err) {
      setRestoreErr(invokeError(err));
    }
  }

  async function confirmRestorePassword() {
    if (!restorePath) return;
    setRestoreErr("");
    try {
      const preview = await prepareRestore(restorePath, restorePw);
      if (preview.conflicts.length) {
        const init: Record<string, "skip" | "replace" | "keep_both"> = {};
        for (const c of preview.conflicts) init[c.date] = "skip";
        setDecisions(init);
        setConflicts(preview.conflicts);
      } else {
        const session = await applyRestore(restorePath, restorePw, []);
        onSession(session);
        setRestorePath(null);
        setRestorePw("");
        setConflicts(null);
      }
    } catch (err) {
      setRestoreErr(invokeError(err));
    }
  }

  async function confirmConflicts() {
    if (!restorePath) return;
    setRestoreErr("");
    try {
      const list = Object.entries(decisions).map(([date, action]) => ({ date, action }));
      const session = await applyRestore(restorePath, restorePw, list);
      onSession(session);
      setRestorePath(null);
      setRestorePw("");
      setConflicts(null);
    } catch (err) {
      setRestoreErr(invokeError(err));
    }
  }

  async function applyFolder(path: string) {
    setPendingFolder(null);
    setLocErr("");
    setLocMsg("");
    try {
      const dest = await changeDataLocationTo(path);
      onDataDir(dest);
      setLocMsg("存放位置已更换，日记已搬过去并核对完整。");
    } catch (err) {
      if (isMissingInvokeCommand(err, "change_data_location_to")) {
        try {
          const dest = await changeDataLocation();
          onDataDir(dest);
          setLocMsg("存放位置已更换，日记已搬过去并核对完整。");
        } catch (inner) {
          const msg = invokeError(inner);
          if (msg !== "已取消。") setLocErr(msg);
        }
        return;
      }
      const msg = invokeError(err);
      if (msg !== "已取消。") setLocErr(msg);
    }
  }

  async function moveLocation() {
    setLocErr("");
    setLocMsg("");
    try {
      const next = await pickFolder("选择新的存放位置");
      if (!next) return;
      const info = await checkFolder(next);
      if (info.hasVault && next.replace(/\\+$/, "") !== dataDir.replace(/\\+$/, "")) {
        setLocErr("这个位置已经有一本日记了，请换一个空文件夹。");
        return;
      }
      const warn = info.cloudWarning || cloudWarningFor(next);
      if (warn) {
        setPendingFolder(next);
        return;
      }
      await applyFolder(next);
    } catch (err) {
      const msg = invokeError(err);
      if (msg !== "已取消。") setLocErr(msg);
    }
  }

  async function revealFolder() {
    setLocErr("");
    try {
      await openDataFolder();
    } catch (err) {
      setLocErr(invokeError(err));
    }
  }

  async function runFullBackup() {
    setConfirmFull(false);
    setBusy("backup");
    setRestoreErr("");
    setImportMsg("");
    try {
      const path = await backupDiary();
      if (path) setImportMsg("完整数据已导出。");
    } catch (err) {
      setRestoreErr(invokeError(err));
    } finally {
      setBusy("");
    }
  }

  async function onPickImport(fileList: File[]) {
    setImportErr("");
    setImportMsg("");
    if (!fileList.length) return;
    const readable = fileList.filter(
      (file) => /\.(txt|md|html|htm)$/i.test(file.name) || (file.type.startsWith("text/") && !/\.rijibu$/i.test(file.name)),
    );
    const others = fileList.filter((file) => !readable.includes(file));
    for (const file of fileList) {
      const head = new Uint8Array(await file.slice(0, 256).arrayBuffer());
      const textHead = new TextDecoder("utf-8", { fatal: false }).decode(head);
      if (looksLikeCompleteBackup(file.name, textHead, head)) {
        setImportErr("这是完整备份，请用「从备份恢复」。");
        return;
      }
    }
    if (!readable.length) {
      setImportErr("请选择日记簿导出的纯文本、Markdown 或网页。");
      return;
    }
    let drafts: ImportedDraft[] = [];
    for (const file of readable) {
      const text = await file.text();
      if (looksLikeCompleteBackup(file.name, text)) {
        setImportErr("这是完整备份，请用「从备份恢复」。");
        return;
      }
      drafts = drafts.concat(parseReadableExport(file.name, text));
    }
    drafts = await fillAttachmentData(drafts, others);
    prepareImport(drafts);
  }

  function prepareImport(drafts: ImportedDraft[]) {
    const unique = new Map<string, ImportedDraft>();
    for (const draft of drafts) unique.set(draft.date, draft);
    const list = [...unique.values()];
    if (!list.length) {
      setImportErr("这份文件里没有读出日记。请确认是日记簿导出的文件。");
      return;
    }
    const conflicts = list
      .filter((draft) => {
        const current = entries[draft.date];
        return current && (current.html.trim() || current.weather.trim() || current.title.trim() || current.attachments.length);
      })
      .map((draft) => draft.date);
    setPendingImport(list);
    setImportConflicts(conflicts);
  }

  async function applyImport(mode: ImportConflictMode) {
    if (!pendingImport) return;
    try {
      const result = await onImportDrafts(pendingImport, mode);
      setPendingImport(null);
      setImportConflicts([]);
      setImportMsg(summarizeImport(result));
    } catch (err) {
      setPendingImport(null);
      setImportConflicts([]);
      setImportErr(invokeError(err) || "这些日记没有导回去，请再试一次。");
    }
  }

  return (
    <aside className="side-panel" aria-label="设置">
      <div className="panel-head">
        <h2>设置</h2>
        <button type="button" className="icon-btn" aria-label="关闭设置" onClick={onClose}>
          <IconClose />
        </button>
      </div>
      <div className="panel-body">
        <section className="settings-section">
          <h3>外观</h3>
          <div className="row">
            <span>主题</span>
            <div className="choice-group" role="group" aria-label="主题">
              {(
                [
                  ["light", "浅色"],
                  ["dark", "深色"],
                  ["system", "跟随系统"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={settings.theme === value ? "is-on" : ""}
                  onClick={() => void onSettings({ theme: value satisfies ThemeMode })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="row">
            <span>字号</span>
            <div className="choice-group" role="group" aria-label="字号">
              {(
                [
                  ["small", "较小"],
                  ["medium", "适中"],
                  ["large", "较大"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={settings.fontSize === value ? "is-on" : ""}
                  onClick={() => void onSettings({ fontSize: value satisfies FontSize })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="row">
            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.reduceMotion}
                onChange={(e) => void onSettings({ reduceMotion: e.target.checked })}
              />
              减少动效
            </label>
          </div>
        </section>

        <section className="settings-section">
          <h3>编辑</h3>
          <div className="row">
            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.showWordCount}
                onChange={(e) => void onSettings({ showWordCount: e.target.checked })}
              />
              显示字数
            </label>
          </div>
          <div className="row">
            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.showLunar}
                onChange={(e) => void onSettings({ showLunar: e.target.checked })}
              />
              在日期旁显示农历
            </label>
          </div>
          <div className="row">
            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.showOnThisDay}
                onChange={(e) => void onSettings({ showOnThisDay: e.target.checked })}
              />
              若去年的今天写过，轻轻提一句
            </label>
          </div>
        </section>

        <section className="settings-section">
          <h3>照片</h3>
          <div className="row">
            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.stripPhotoLocation}
                onChange={(e) => void onSettings({ stripPhotoLocation: e.target.checked })}
              />
              导入照片时去掉拍摄位置等信息
            </label>
          </div>
          <p className="muted">建议保持开启，避免把拍摄地点一并留在照片里。</p>
        </section>

        <section className="settings-section">
          <h3>存放位置</h3>
          <div className="path-box">{dataDir}</div>
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => void moveLocation()}>
              更换位置
            </button>
            <button type="button" className="btn" onClick={() => void revealFolder()}>
              打开这个文件夹
            </button>
          </div>
          {cloudWarningFor(dataDir) ? <p className="warn-text">{cloudWarningFor(dataDir)}</p> : null}
          {locMsg ? <p className="muted">{locMsg}</p> : null}
          {locErr ? <p className="field"><span className="error">{locErr}</span></p> : null}
        </section>

        <section className="settings-section">
          <h3>启动</h3>
          <div className="row">
            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.autoStart}
                onChange={(e) => void onSettings({ autoStart: e.target.checked })}
              />
              开机后打开日记簿
            </label>
          </div>
          <p className="muted">
            {runtime.devBuild
              ? "开机后打开日记簿，仍要先输入密码。当前是开发中的版本，不会改动这台电脑的开机项。安装正式版本后，打开这个开关才会在开机时启动。"
              : "开机后打开日记簿，仍要先输入密码。"}
          </p>
        </section>

        <section className="settings-section">
          <h3>密码</h3>
          <p className="muted">更改后请务必记住新密码。密码忘了，日记就无法找回。更改后，日记和附件都只能用新密码打开。</p>
          <form onSubmit={(e) => void submitPassword(e)}>
            <div className="field">
              <label htmlFor="cur-pw">当前密码</label>
              <input id="cur-pw" type="password" autoComplete="current-password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="new-pw">新密码</label>
              <input id="new-pw" type="password" autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="new-pw2">再输入一次新密码</label>
              <input id="new-pw2" type="password" autoComplete="new-password" value={newPw2} onChange={(e) => setNewPw2(e.target.value)} />
              {pwErr ? <div className="error">{pwErr}</div> : null}
              {pwMsg ? <div className="muted">{pwMsg}</div> : null}
            </div>
            <button type="submit" className="btn">
              更改密码
            </button>
          </form>
        </section>

        <section className="settings-section">
          <h3>备份，用来恢复</h3>
          <p className="muted">备份会把日记和附件一起带走，并且仍然加密。换电脑后，输入同一个密码就能打开，接着写。</p>
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => void runBackup()} disabled={busy === "backup"}>
              {busy === "backup" ? "正在备份…" : "备份日记"}
            </button>
            <button type="button" className="btn" onClick={() => void pickRestore()}>
              从备份恢复
            </button>
          </div>
          {restoreErr ? (
            <p className="field">
              <span className="error">{restoreErr}</span>
            </p>
          ) : null}

          <h3 className="subhead">定时备份</h3>
          <div className="row">
            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.scheduledBackupEnabled}
                onChange={(e) => void enableScheduled(e.target.checked)}
              />
              按时把备份复制到指定的文件夹
            </label>
          </div>
          <p className="muted">默认关掉。开启后，隔一段时间会把已经加密的备份（日记和附件）复制过去，写日记时不会打断你。</p>
          {settings.scheduledBackupEnabled ? (
            <>
              <div className="row">
                <span>间隔</span>
                <div className="choice-group" role="group" aria-label="备份间隔">
                  {(
                    [
                      ["1", "每天"],
                      ["3", "每 3 天"],
                      ["7", "每 7 天"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={settings.scheduledBackupInterval === value ? "is-on" : ""}
                      onClick={() => void onSettings({ scheduledBackupInterval: value satisfies BackupInterval })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label htmlFor="backup-folder">备份到</label>
                <div className="path-row">
                  <input
                    id="backup-folder"
                    type="text"
                    value={settings.scheduledBackupFolder}
                    onChange={(e) => void onSettings({ scheduledBackupFolder: e.target.value })}
                    placeholder="例如：文档\日记簿备份"
                  />
                  <button type="button" className="btn" onClick={() => void pickBackupFolder()}>
                    选用位置
                  </button>
                </div>
              </div>
              <p className={settings.lastBackupError ? "backup-fail" : "muted"}>
                {settings.lastBackupError
                  ? settings.lastBackupError
                  : settings.lastBackupAt
                    ? formatBackupTime(settings.lastBackupAt)
                    : "还没有做过定时备份。"}
              </p>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn"
                  disabled={backupBusy}
                  onClick={() => {
                    setBackupBusy(true);
                    try {
                      onBackupNow();
                    } finally {
                      window.setTimeout(() => setBackupBusy(false), 800);
                    }
                  }}
                >
                  现在备份一次
                </button>
              </div>
            </>
          ) : null}
        </section>

        <section className="settings-section">
          <h3>导出，用来在别处阅读</h3>
          <p className="warn-text">导出成纯文本、Markdown 或网页后，文件不再加密，谁打开都能看。附件也会写成普通文件。请只放在你信任的地方。</p>
          <div className="date-range date-range-cn">
            <DateField label="从" value={exportFrom} onChange={setExportFrom} />
            <DateField label="到" value={exportTo} onChange={setExportTo} />
          </div>
          <p className="muted">不选日期，就会导出全部日记。</p>
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => setExportWarn("txt")}>
              导出纯文本
            </button>
            <button type="button" className="btn" onClick={() => setExportWarn("md")}>
              导出 Markdown
            </button>
            <button type="button" className="btn" onClick={() => setExportWarn("html")}>
              导出网页
            </button>
          </div>
          <h3 className="subhead">把以前导出的文件导回来</h3>
          <p className="muted">可以导回日记簿自己导出的纯文本、Markdown 或网页。若导出文件夹里还有附件，也可以一并选上。同一天已经写过时，会先问你怎么处理。</p>
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => importRef.current?.click()}>
              导回导出的文件
            </button>
            <input
              ref={importRef}
              className="hidden-input"
              type="file"
              multiple
              tabIndex={-1}
              onChange={(e) => {
                void onPickImport(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </div>
          {importErr ? (
            <p className="field">
              <span className="error">{importErr}</span>
            </p>
          ) : null}
          {importMsg ? <p className="muted">{importMsg}</p> : null}

          <h3 className="subhead">导出完整数据</h3>
          <p className="muted">把全部日记和附件导出成一份完整备份，以后可以用上面的「从备份恢复」导回来。这份文件是加密的，和「用来在别处阅读」的导出不是同一种。</p>
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => setConfirmFull(true)} disabled={busy === "backup"}>
              {busy === "backup" ? "正在导出…" : "导出完整数据"}
            </button>
          </div>
        </section>

        <section className="settings-section">
          <h3>关于</h3>
          <p className="muted">日记簿 1.0。日记和附件都用你设定的密码加密保存。密码忘了，日记就无法找回。</p>
        </section>
      </div>

      {exportWarn ? (
        <Dialog title="导出前请留意" confirmLabel="仍然导出" onCancel={() => setExportWarn(null)} onConfirm={() => void runExport(exportWarn)}>
          <p>导出的纯文本、Markdown 或网页谁打开都能看，不会再受密码保护。附件也会写成普通文件。请确认要继续。</p>
        </Dialog>
      ) : null}

      {restorePath && !conflicts ? (
        <Dialog
          title="从备份恢复"
          confirmLabel="继续"
          onCancel={() => {
            setRestorePath(null);
            setRestorePw("");
          }}
          onConfirm={() => void confirmRestorePassword()}
        >
          <p>请输入这份备份当时使用的密码。密码不对，打不开这份备份。</p>
          <div className="field">
            <label htmlFor="restore-pw">备份密码</label>
            <input id="restore-pw" type="password" value={restorePw} onChange={(e) => setRestorePw(e.target.value)} autoFocus />
          </div>
          {restoreErr ? <div className="error">{restoreErr}</div> : null}
        </Dialog>
      ) : null}

      {restorePath && conflicts ? (
        <Dialog
          title="这一天已经有日记了"
          confirmLabel="按选择恢复"
          onCancel={() => {
            setConflicts(null);
            setRestorePath(null);
            setRestorePw("");
          }}
          onConfirm={() => void confirmConflicts()}
        >
          <p>备份里有些日子和现在的日记重叠。请选择怎么处理，不会在你没选的情况下直接覆盖。</p>
          <div className="field">
            <label htmlFor="apply-all">其余都这样处理</label>
            <select
              id="apply-all"
              value={applyAll}
              onChange={(e) => {
                const v = e.target.value as "skip" | "replace" | "keep_both" | "";
                setApplyAll(v);
                if (v) {
                  const next = { ...decisions };
                  for (const c of conflicts) next[c.date] = v;
                  setDecisions(next);
                }
              }}
            >
              <option value="">分别选择</option>
              <option value="skip">跳过</option>
              <option value="replace">替换</option>
              <option value="keep_both">先留一份</option>
            </select>
          </div>
          <ul className="conflict-list">
            {conflicts.map((c) => (
              <li key={c.date}>
                <div className="result-date">{formatLongDate(c.date)}</div>
                <div className="muted">现在：{c.currentTitle || "（无标题）"}</div>
                <div className="muted">备份：{c.incomingTitle || "（无标题）"}</div>
                <div className="choice-group" role="group">
                  {(
                    [
                      ["skip", "跳过"],
                      ["replace", "替换"],
                      ["keep_both", "先留一份"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={decisions[c.date] === value ? "is-on" : ""}
                      onClick={() => setDecisions((d) => ({ ...d, [c.date]: value }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {restoreErr ? <div className="error">{restoreErr}</div> : null}
        </Dialog>
      ) : null}

      {confirmFull ? (
        <Dialog
          title="导出完整数据"
          confirmLabel="导出"
          onCancel={() => setConfirmFull(false)}
          onConfirm={() => void runFullBackup()}
        >
          <p>这是一份完整备份，包含全部日记和附件，会加密保存。以后用「从备份恢复」、输入同一个密码就能导回来。和上面那种谁打开都能看的导出不是同一种。</p>
        </Dialog>
      ) : null}

      {pendingFolder ? (
        <Dialog
          title="这个位置可能会被同步"
          confirmLabel="仍然更换"
          onCancel={() => setPendingFolder(null)}
          onConfirm={() => void applyFolder(pendingFolder)}
        >
          <p>{cloudWarningFor(pendingFolder)}</p>
        </Dialog>
      ) : null}

      {pendingImport && importConflicts.length === 0 ? (
        <Dialog
          title="导回这些日记？"
          confirmLabel="导回"
          onCancel={() => setPendingImport(null)}
          onConfirm={() => void applyImport("replace")}
        >
          <p>读到 {pendingImport.length} 天的日记，和现在写过的日子没有冲突。</p>
        </Dialog>
      ) : null}

      {pendingImport && importConflicts.length > 0 ? (
        <div className="modal-root" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
          <button type="button" className="modal-backdrop" aria-label="关闭" onClick={() => setPendingImport(null)} />
          <div className="modal-card">
            <h2 id="conflict-title">这几天已经写过</h2>
            <p>导回的内容里，{formatConflictDates(importConflicts)}已经有日记。请选一种处理方式。不会在你没选的时候直接覆盖。</p>
            <div className="choice-actions">
              <button type="button" className="btn" onClick={() => void applyImport("skip")}>
                跳过这些天
              </button>
              <button type="button" className="btn" onClick={() => void applyImport("keep")}>
                先留一份
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void applyImport("replace")}>
                用导回的替换
              </button>
              <button type="button" className="btn-text" onClick={() => setPendingImport(null)}>
                取消
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </aside>
  );
}
