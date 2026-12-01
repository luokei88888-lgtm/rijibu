import {
  entryHasContent,
  formatConflictDates,
  looksLikeCompleteBackup,
  mergeImportedEntry,
  parseMarkdownExport,
  parsePlainExport,
  parseReadableExport,
  parseWebExport,
  summarizeImport,
  rewriteImportedImages,
} from "./importDiary.ts";
import { cloudWarningFor, CLOUD_FOLDER_WARNING, isCloudFolder } from "./location.ts";
import { emptyEntry } from "./types.ts";

function assert(cond: unknown, message: string): void {
  if (!cond) throw new Error(message);
}

function run() {
  const txt = `日记簿
以下是导出的纯文本。这种文件谁打开都能看。

————————
2026年11月26日 星期三
天气：晴

正文里有一张图。

［图片：海边.jpg］

［附件：服务器相关说明.docx → 2026-11-26-服务器相关说明.docx］

————————
2026年11月20日 星期五

傍晚下了小雨。
`;
  const plain = parsePlainExport(txt);
  assert(plain.length === 2, `expected 2 days, got ${plain.length}`);
  assert(plain[0].date === "2026-11-26", plain[0].date);
  assert(plain[0].weather === "晴", plain[0].weather);
  assert(plain[0].html.includes("正文里有一张图"), plain[0].html);
  assert(plain[0].attachments.some((a) => a.kind === "image" && a.name === "海边.jpg"), "image placeholder should be collected");
  const docx = plain[0].attachments.find((a) => a.name === "服务器相关说明.docx");
  assert(docx && docx.exportName === "2026-11-26-服务器相关说明.docx", "docx mapping should be kept");
  assert(!plain[0].html.includes("服务器相关说明"), "file attachment lines should be stripped from body");
  assert(plain[1].date === "2026-11-20", plain[1].date);

  const md = parseMarkdownExport(`# 日记簿

> 以下是导出的 Markdown。这种文件谁打开都能看。

## 2026年11月26日 星期三
天气：多云

把这件事记下来，**很重要**。

- 附件：[说明.pdf](日记簿-导出-附件/2026-11-26-说明.pdf)
`);
  assert(md.length === 1 && md[0].date === "2026-11-26", "markdown date");
  assert(md[0].weather === "多云", md[0].weather);
  assert(md[0].html.includes("<strong>很重要</strong>"), md[0].html);
  assert(md[0].attachments[0]?.name === "说明.pdf", "markdown attachment name");
  assert(md[0].attachments[0]?.href?.includes("2026-11-26-说明.pdf"), "markdown href");

  const html = `<article>
  <h1>2026年11月26日 星期三</h1>
  <p class="weather">天气：晴</p>
  <div class="body"><p>看见海。</p><img src="日记簿-导出-附件/2026-11-26-海边.jpg" alt="海边.jpg"></div>
  <p class="file">附件：<a href="日记簿-导出-附件/2026-11-26-说明.pdf">说明.pdf</a></p>
</article>`;
  const web = parseWebExport(html);
  assert(web.length === 1 && web[0].date === "2026-11-26", "web date");
  assert(web[0].weather === "晴", web[0].weather);
  assert(web[0].html.includes("看见海"), web[0].html);
  assert(web[0].attachments.some((a) => a.kind === "image" && a.name === "海边.jpg"), "web image");
  assert(web[0].attachments.some((a) => a.kind === "file" && a.name === "说明.pdf"), "web file");

  assert(parseReadableExport("日记.txt", txt).length === 2, "readable txt");
  assert(looksLikeCompleteBackup("日记簿-备份.rijibu"), "rijibu suffix is a complete backup");
  assert(looksLikeCompleteBackup("backup.json", JSON.stringify({ kind: "rijibu-backup-proto", version: 1 })), "proto backup json");
  assert(looksLikeCompleteBackup("readme.txt", "kind=rijibu-backup\nversion=1"), "backup sidecar text");
  assert(!looksLikeCompleteBackup("日记簿-导出.txt", txt), "readable export is not a complete backup");

  const current = emptyEntry("2026-11-26");
  current.html = "<p>已经写过。</p>";
  current.weather = "雨";
  assert(entryHasContent(current), "written entry");
  assert(mergeImportedEntry(current, plain[0], "skip") === null, "skip keeps the current day");
  const replaced = mergeImportedEntry(current, plain[0], "replace");
  assert(replaced && replaced.html.includes("正文里有一张图") && !replaced.html.includes("已经写过"), "replace uses imported text");
  const kept = mergeImportedEntry(current, plain[0], "keep");
  assert(kept && kept.html.includes("已经写过") && kept.html.includes("下面是导回的另一份") && kept.html.includes("正文里有一张图"), kept?.html ?? "");
  assert(kept && kept.weather === "雨", "keep should not overwrite an existing weather");
  const fresh = mergeImportedEntry(undefined, plain[1], "skip");
  assert(fresh && fresh.date === "2026-11-20" && fresh.html.includes("傍晚下了小雨"), "new days are written even in skip mode");

  assert(formatConflictDates(["2026-11-26", "2026-11-20"]).includes("11月26日"), formatConflictDates(["2026-11-26", "2026-11-20"]));
  assert(summarizeImport({ added: 1, replaced: 0, kept: 1, skipped: 2 }) === "已经导回。新写入 1 天，有 1 天先留了一份，跳过了 2 天。", summarizeImport({ added: 1, replaced: 0, kept: 1, skipped: 2 }));
  assert(summarizeImport({ added: 0, replaced: 0, kept: 0, skipped: 0 }) === "没有需要写入的日记。", "empty result");

  const rewritten = rewriteImportedImages("<p>［图片：海边.jpg］</p>", [{ id: "a1", name: "海边.jpg", src: "blob:1" }]);
  assert(rewritten.includes('data-attachment-id="a1"') && rewritten.includes("海边.jpg"), rewritten);

  assert(isCloudFolder("C:\\\\Users\\\\DELL\\\\OneDrive\\\\日记簿"), "onedrive");
  assert(isCloudFolder("D:\\\\坚果云\\\\日记簿"), "nutstore");
  assert(isCloudFolder("C:\\\\Users\\\\DELL\\\\iCloudDrive\\\\日记簿"), "icloud");
  assert(!isCloudFolder("C:\\\\Users\\\\DELL\\\\Documents\\\\日记簿"), "local documents is not cloud");
  assert(cloudWarningFor("C:\\\\Users\\\\DELL\\\\OneDrive\\\\日记簿") === CLOUD_FOLDER_WARNING, "same wording as first-run");

  console.log("importDiary.test.ts: all checks passed");
}

run();
