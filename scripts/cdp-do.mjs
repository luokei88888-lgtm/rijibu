import { writeFileSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const port = process.env.RIJIBU_CDP_PORT || "19223";
const cmd = process.argv[2];
const arg = process.argv[3];

async function listTargets() {
  const urls = [`http://127.0.0.1:${port}/json/list`, `http://127.0.0.1:${port}/json`];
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

async function connect() {
  let targets = null;
  for (let i = 0; i < 30; i++) {
    try {
      targets = await listTargets();
      if (Array.isArray(targets) && targets.length) break;
    } catch {}
    await sleep(300);
  }
  if (!targets?.length) {
    console.error("NO_CDP_TARGETS");
    process.exit(2);
  }
  const page =
    targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl) ||
    targets.find((t) => t.webSocketDebuggerUrl);
  if (!page) {
    console.error("NO_PAGE");
    process.exit(3);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  let id = 0;
  function call(method, params = {}) {
    const msgId = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout " + method)), 20000);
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
  return { ws, call, title: page.title, url: page.url };
}

function setNativeValueExpr(selector, value) {
  return `(function(){
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return "missing";
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return "ok";
  })()`;
}

if (cmd === "shot") {
  if (!arg) { console.error("need output path"); process.exit(1); }
  const { ws, call } = await connect();
  await call("Page.enable");
  await sleep(200);
  const shot = await call("Page.captureScreenshot", { format: "png", fromSurface: true });
  const buf = Buffer.from(shot.data, "base64");
  writeFileSync(arg, buf);
  console.log("SAVED", arg, "bytes=" + buf.length);
  ws.close();
} else if (cmd === "eval") {
  const expr = arg?.startsWith("@") ? readFileSync(arg.slice(1), "utf8") : arg;
  if (!expr) { console.error("need expression"); process.exit(1); }
  const { ws, call } = await connect();
  const result = await call("Runtime.evaluate", {
    expression: expr,
    awaitPromise: true,
    returnByValue: true,
  });
  const val = result?.result?.value ?? result?.result?.description ?? "";
  if (result?.exceptionDetails) {
    console.error("EVAL_ERR", JSON.stringify(result.exceptionDetails));
    process.exit(5);
  }
  console.log("EVAL", typeof val === "string" ? val : JSON.stringify(val));
  ws.close();
} else if (cmd === "unlock") {
  const pw = process.env.RIJIBU_SHOT_PASSWORD;
  if (!pw) { console.error("missing password env"); process.exit(1); }
  const { ws, call } = await connect();
  const filled = await call("Runtime.evaluate", {
    expression: setNativeValueExpr("#pw", pw),
    returnByValue: true,
  });
  if (filled?.result?.value !== "ok") {
    console.error("FILL_FAIL", JSON.stringify(filled));
    process.exit(6);
  }
  await call("Runtime.evaluate", {
    expression: `(function(){ const b=document.querySelector("button.btn-primary"); if(!b) return "missing"; b.click(); return "clicked"; })()`,
    returnByValue: true,
  });
  let ok = false;
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const st = await call("Runtime.evaluate", {
      expression: `(function(){
        if (document.querySelector(".app-header")) return "app";
        const err = document.querySelector(".lock-error");
        if (err && err.textContent.trim()) return "err:" + err.textContent.trim();
        if (document.querySelector(".lock-screen")) return "lock";
        return "other";
      })()`,
      returnByValue: true,
    });
    const v = st?.result?.value;
    if (v === "app") { ok = true; break; }
    if (typeof v === "string" && v.startsWith("err:")) {
      console.error("UNLOCK_FAIL");
      process.exit(7);
    }
  }
  if (!ok) { console.error("UNLOCK_TIMEOUT"); process.exit(8); }
  console.log("UNLOCKED");
  ws.close();
} else if (cmd === "click-text") {
  const text = arg;
  const { ws, call } = await connect();
  const r = await call("Runtime.evaluate", {
    expression: `(function(){
      const want = ${JSON.stringify(text)};
      const nodes = [...document.querySelectorAll("button, a, [role=button]")];
      const el = nodes.find((n) => (n.textContent || "").replace(/\\s+/g, "").includes(want.replace(/\\s+/g, "")));
      if (!el) return "missing";
      el.click();
      return "clicked";
    })()`,
    returnByValue: true,
  });
  console.log("CLICK", r?.result?.value);
  if (r?.result?.value !== "clicked") process.exit(9);
  ws.close();
} else if (cmd === "fill") {
  const selector = process.argv[3];
  const value = process.argv[4] ?? "";
  const { ws, call } = await connect();
  const r = await call("Runtime.evaluate", {
    expression: setNativeValueExpr(selector, value),
    returnByValue: true,
  });
  console.log("FILL", r?.result?.value);
  ws.close();
} else if (cmd === "attach") {
  const files = process.argv.slice(3);
  if (!files.length) { console.error("need file paths"); process.exit(1); }
  const { ws, call } = await connect();
  await call("DOM.enable");
  const doc = await call("DOM.getDocument", { depth: 0 });
  const found = await call("DOM.querySelector", {
    nodeId: doc.root.nodeId,
    selector: 'input[type="file"]',
  });
  if (!found.nodeId) {
    console.error("NO_FILE_INPUT");
    process.exit(9);
  }
  await call("DOM.setFileInputFiles", { nodeId: found.nodeId, files });
  console.log("ATTACHED", files.length);
  ws.close();
} else {
  console.error("usage: shot|eval|unlock|click-text|fill|attach");
  process.exit(1);
}
