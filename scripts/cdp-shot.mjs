
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const port = process.env.RIJIBU_CDP_PORT || "19223";
const out = process.argv[2];
if (!out) {
  console.error("usage: node cdp-shot.mjs <out.png>");
  process.exit(1);
}

async function listTargets() {
  const urls = [
    `http://127.0.0.1:${port}/json/list`,
    `http://127.0.0.1:${port}/json`,
  ];
  let lastErr;
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url} ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

let targets = null;
for (let i = 0; i < 25; i++) {
  try {
    targets = await listTargets();
    if (Array.isArray(targets) && targets.length) break;
  } catch {}
  await sleep(400);
}
if (!targets || !targets.length) {
  console.error("NO_CDP_TARGETS");
  process.exit(2);
}
const page =
  targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl) ||
  targets.find((t) => t.webSocketDebuggerUrl);
if (!page) {
  console.error("NO_PAGE " + JSON.stringify(targets));
  process.exit(3);
}
console.log("target", page.title || "", page.url || "", page.type || "");

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve);
  ws.addEventListener("error", reject);
});

let id = 0;
function call(method, params = {}) {
  const msgId = ++id;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout " + method)), 15000);
    const onMsg = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.id === msgId) {
          clearTimeout(timer);
          ws.removeEventListener("message", onMsg);
          if (data.error) reject(new Error(JSON.stringify(data.error)));
          else resolve(data.result || {});
        }
      } catch (err) {
        clearTimeout(timer);
        ws.removeEventListener("message", onMsg);
        reject(err);
      }
    };
    ws.addEventListener("message", onMsg);
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });
}

await call("Page.enable");
await sleep(400);
const shot = await call("Page.captureScreenshot", {
  format: "png",
  fromSurface: true,
  captureBeyondViewport: false,
});
if (!shot.data) {
  console.error("NO_IMAGE");
  process.exit(4);
}
const buf = Buffer.from(shot.data, "base64");
writeFileSync(out, buf);
console.log("SAVED", out, "bytes=" + buf.length);
ws.close();
