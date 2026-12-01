import { useState, type FormEvent } from "react";
import { checkFolder, pickFolder } from "../lib/api";
import { invokeError } from "../lib/text";

const SETUP_POINTS = [
  "每次打开日记簿，都需要输入这个密码。",
  "日记和附件都会用这个密码加密保存。",
  "只把文件复制到另一台电脑，没有密码打不开。",
  "这台电脑坏了，把备份拷到新电脑上，输入同一个密码就能打开。",
  "密码忘了，日记就无法找回，也没有别的办法可以找回。",
];

type SetupProps = {
  defaultDir: string;
  cloudWarning: string | null;
  onSubmit: (password: string, dataDir: string) => Promise<void>;
  onOpenExisting: (dataDir: string) => void;
  onRestore: () => void;
};

export function SetupScreen({ defaultDir, cloudWarning, onSubmit, onOpenExisting, onRestore }: SetupProps) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [dataDir, setDataDir] = useState(defaultDir);
  const [warning, setWarning] = useState(cloudWarning ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function changeDir() {
    try {
      const picked = await pickFolder("选择日记存放的位置");
      if (!picked) return;
      const info = await checkFolder(picked);
      if (info.hasVault) {
        setError("这个位置已经有一本日记了。请改用下面的「打开已有的日记」，或另选一个文件夹。");
        return;
      }
      setDataDir(picked);
      setWarning(info.cloudWarning ?? "");
      setError("");
    } catch (err) {
      setError(invokeError(err));
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (a.length < 4) {
      setError("请至少设定 4 个字符，并请选一个你不会忘掉的密码。");
      return;
    }
    if (a !== b) {
      setError("两次输入的密码不一致。");
      return;
    }
    if (!dataDir.trim()) {
      setError("请选择日记存放的位置。");
      return;
    }
    setError("");
    setBusy(true);
    try {
      await onSubmit(a, dataDir);
    } catch (err) {
      setError(invokeError(err));
      setBusy(false);
    }
  }

  return (
    <div className="lock-screen">
      <form className="lock-card" onSubmit={handleSubmit}>
        <h1 className="lock-title">日记簿</h1>
        <p className="lock-lead">设定打开密码</p>
        <ul className="setup-copy">
          {SETUP_POINTS.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="field">
          <label htmlFor="pw-a">密码</label>
          <input
            id="pw-a"
            type="password"
            autoComplete="new-password"
            value={a}
            onChange={(e) => setA(e.target.value)}
            autoFocus
          />
        </div>
        <div className="field">
          <label htmlFor="pw-b">再输入一次</label>
          <input
            id="pw-b"
            type="password"
            autoComplete="new-password"
            value={b}
            onChange={(e) => setB(e.target.value)}
          />
        </div>
        <div className="field">
          <label>存放位置</label>
          <div className="path-box">{dataDir || "尚未选择"}</div>
          {warning ? <p className="warn-text">{warning}</p> : null}
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => void changeDir()}>
              更换位置
            </button>
          </div>
        </div>
        <p className="lock-error">{error}</p>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "正在打开…" : "设定密码并打开"}
        </button>
        <div className="lock-alt">
          <button type="button" className="linkish" onClick={() => onOpenExisting(dataDir)}>
            打开已有的日记
          </button>
          <span className="dot-sep">·</span>
          <button type="button" className="linkish" onClick={onRestore}>
            从备份恢复
          </button>
        </div>
      </form>
    </div>
  );
}

type UnlockProps = {
  dataDir: string | null;
  onSubmit: (password: string) => Promise<boolean>;
  onRelocate: () => void;
  onRestore: () => void;
};

export function UnlockScreen({ dataDir, onSubmit, onRelocate, onRestore }: UnlockProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!password) {
      setError("请输入密码。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const ok = await onSubmit(password);
      if (!ok) {
        setError("密码不对。");
        setBusy(false);
      }
    } catch (err) {
      setError(invokeError(err));
      setBusy(false);
    }
  }

  return (
    <div className="lock-screen">
      <form className="lock-card" onSubmit={handleSubmit}>
        <h1 className="lock-title">日记簿</h1>
        <p className="lock-lead">输入密码打开日记</p>
        {dataDir ? <p className="lock-path">{dataDir}</p> : null}
        <div className="field">
          <label htmlFor="pw">密码</label>
          <input
            id="pw"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
        </div>
        <p className="lock-error">{error}</p>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "正在打开…" : "打开日记"}
        </button>
        <div className="lock-alt">
          <button type="button" className="linkish" onClick={onRelocate}>
            日记不在这里？
          </button>
          <span className="dot-sep">·</span>
          <button type="button" className="linkish" onClick={onRestore}>
            从备份恢复
          </button>
        </div>
      </form>
    </div>
  );
}

type MissingProps = {
  dataDir: string | null;
  onLocate: () => void;
  onRestore: () => void;
  onFresh: () => void;
};

export function MissingScreen({ dataDir, onLocate, onRestore, onFresh }: MissingProps) {
  return (
    <div className="lock-screen">
      <div className="lock-card">
        <h1 className="lock-title">日记簿</h1>
        <p className="lock-lead">找不到以前的日记</p>
        {dataDir ? (
          <p className="lock-path">上次使用的位置：{dataDir}</p>
        ) : (
          <p className="muted">没有找到以前保存的日记。</p>
        )}
        <p className="setup-copy" style={{ listStyle: "none", paddingLeft: 0 }}>
          如果文件夹被移动或改了名字，请重新指定它的位置。也可以从备份恢复。
        </p>
        <div className="btn-row" style={{ justifyContent: "center" }}>
          <button type="button" className="btn btn-primary" onClick={onLocate}>
            查找存放的文件夹
          </button>
        </div>
        <div className="lock-alt">
          <button type="button" className="linkish" onClick={onRestore}>
            从备份恢复
          </button>
          <span className="dot-sep">·</span>
          <button type="button" className="linkish" onClick={onFresh}>
            开始一本新的日记
          </button>
        </div>
      </div>
    </div>
  );
}
