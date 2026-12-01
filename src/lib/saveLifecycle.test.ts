import { emptyEntry, type Entry } from "./types.ts";
import {
  CLOSE_SAVE_TIMEOUT_MS,
  fieldsFromEntry,
  mergeFlushSuccess,
  persistableSnapshot,
  saveStatusClass,
  saveStatusLabel,
  shouldFlushBeforeLeave,
  withTimeout,
} from "./saveLifecycle.ts";

function assert(cond: unknown, message: string): void {
  if (!cond) throw new Error(message);
}

function entry(date: string, html: string, extra: Partial<Entry> = {}): Entry {
  return { ...emptyEntry(date), html, ...extra };
}

async function run() {
  const date = "2026-12-01";
  const committed = fieldsFromEntry(entry(date, "<p>今天很好</p>"));
  const composingLive = { ...committed, html: "<p>今天很好ni</p>" };

  const duringIme = persistableSnapshot({
    composing: true,
    live: composingLive,
    committed,
  });
  assert(duringIme.html === committed.html, "IME in-progress marks must not be persisted");
  assert(duringIme.html !== composingLive.html, "live composing html must be ignored");

  const afterCommit = persistableSnapshot({
    composing: false,
    live: { ...committed, html: "<p>今天很好呢</p>" },
    committed,
  });
  assert(afterCommit.html === "<p>今天很好呢</p>", "committed typing after IME must be persisted");

  const noSnapshot = persistableSnapshot({
    composing: true,
    live: composingLive,
    committed: null,
  });
  assert(noSnapshot.html === composingLive.html, "without a committed snapshot, keep the live text rather than inventing one");

  const otherDay = persistableSnapshot({
    composing: true,
    live: composingLive,
    committed: { ...committed, date: "2026-11-30" },
  });
  assert(otherDay.html === composingLive.html, "a snapshot from another day must not be used");

  assert(shouldFlushBeforeLeave({ dirty: true, timerPending: false }) === true, "date change must flush when dirty even if the 1s timer is not running");
  assert(shouldFlushBeforeLeave({ dirty: false, timerPending: true }) === true, "a pending timer still means unsaved work");
  assert(shouldFlushBeforeLeave({ dirty: false, timerPending: false }) === false, "a clean day does not need a leave flush");

  const started = fieldsFromEntry(entry(date, "<p>你好</p>", { title: "", weather: "晴" }));
  const saved = entry(date, "<p>你好</p>", {
    title: "",
    weather: "晴",
    createdAt: "2026-12-01T04:00:00.000Z",
    updatedAt: "2026-12-01T04:00:01.000Z",
  });
  const staleLatest = entry(date, "<p>你好世界</p>", { title: "", weather: "晴" });
  const stale = mergeFlushSuccess({ started, latest: staleLatest, saved });
  assert(stale.dirty === true, "newer typing during a save must stay dirty");
  assert(stale.entry.html === "<p>你好世界</p>", "must keep the later text, not write back the older saved body");
  assert(stale.entry.createdAt === "2026-12-01T04:00:00.000Z", "keep createdAt from the finished save when the later draft has none");

  const clean = mergeFlushSuccess({ started, latest: entry(date, "<p>你好</p>", { title: "", weather: "晴" }), saved });
  assert(clean.dirty === false, "matching content can clear dirty");
  assert(clean.entry === saved || clean.entry.updatedAt === saved.updatedAt, "use the saved entry when nothing newer was typed");
  assert(clean.entry.html === "<p>你好</p>", "saved body stays as returned");

  const weatherTyped = mergeFlushSuccess({
    started,
    latest: entry(date, "<p>你好</p>", { title: "", weather: "雨" }),
    saved,
  });
  assert(weatherTyped.dirty === true && weatherTyped.entry.weather === "雨", "weather changed during save must stay dirty");

  assert(saveStatusLabel("dirty") === "正在保存", "in-progress edits still use the saving label");
  assert(saveStatusLabel("saving") === "正在保存", "active save uses the saving label");
  assert(saveStatusLabel("saved") === "已保存", "saved label");
  assert(saveStatusLabel("error") === "没能保存", "a failed save must not reuse 正在保存");
  assert(saveStatusLabel("idle") === "", "idle has no footer label");
  assert(saveStatusClass("error") === "save-err", "failed save uses the error style");
  assert(saveStatusClass("saved") === "save-ok", "saved uses the ok style");
  assert(saveStatusClass("dirty") === "save-busy", "dirty uses the busy style");


  assert(CLOSE_SAVE_TIMEOUT_MS > 0 && CLOSE_SAVE_TIMEOUT_MS <= 5000, "close should wait briefly for a save, not indefinitely");

  const quick = await withTimeout(Promise.resolve("saved"), 200);
  assert(quick === "saved", "a finished save should win the timeout race");
  const late = await withTimeout(new Promise(() => {}), 30);
  assert(late === "timeout", "a hung save must not block close after the timeout");
  try {
    await withTimeout(Promise.reject(new Error("fail")), 200);
    assert(false, "a failed save should still reject before the timeout");
  } catch (err) {
    assert(err instanceof Error && err.message === "fail", "save errors should surface before timeout");
  }

  console.log("saveLifecycle.test.ts: all checks passed");
}

void run();
