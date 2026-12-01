import { formatMonthDay } from "./dates.ts";
import { emptyEntry, isEntryWritten, type Entry } from "./types.ts";

export type ImportedAttachment = {
  kind: "image" | "file";
  name: string;
  exportName?: string;
  href?: string;
  mime: string;
  data?: Uint8Array;
};

export type ImportedDraft = {
  date: string;
  weather: string;
  html: string;
  attachments: ImportedAttachment[];
};

export type ImportConflictMode = "skip" | "replace" | "keep";

export type ImportApplyResult = {
  added: number;
  skipped: number;
  replaced: number;
  kept: number;
};

const DATE_LINE = /^(\d{4})年(\d{1,2})月(\d{1,2})日/;

export function parseLongDateLine(line: string): string | null {
  const match = line.trim().match(DATE_LINE);
  if (!match) return null;
  const [, year, month, day] = match;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function paragraphsToHtml(text: string): string {
  const blocks = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (!blocks.length) return "";
  return blocks
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function markdownToHtml(text: string): string {
  const blocks = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (!blocks.length) return "";
  return blocks
    .map((block) => {
      const escaped = escapeHtml(block).replace(/\n/g, "<br>");
      const withMarks = escaped
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/\*(.+?)\*/g, "<em>$1</em>");
      return `<p>${withMarks}</p>`;
    })
    .join("");
}

function takeWeather(lines: string[]): { weather: string; rest: string[] } {
  const next = [...lines];
  while (next.length && !next[0].trim()) next.shift();
  if (next[0]?.startsWith("天气：")) {
    const weather = next.shift()!.slice(3).trim();
    while (next.length && !next[0].trim()) next.shift();
    return { weather, rest: next };
  }
  return { weather: "", rest: next };
}

function attachmentFromMatch(kind: ImportedAttachment["kind"], name: string, exportName?: string, href?: string): ImportedAttachment {
  return {
    kind,
    name: name.trim(),
    exportName: exportName?.trim() || undefined,
    href,
    mime: kind === "image" ? "image/jpeg" : "application/octet-stream",
  };
}

function stripAttachmentLines(lines: string[]): { body: string[]; names: ImportedAttachment[] } {
  const names: ImportedAttachment[] = [];
  const body: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    const image = trimmed.match(/^［图片：(.+)］$/) || trimmed.match(/^\[图片：(.+)\]$/);
    const bareImage = trimmed === "［图片］" || trimmed === "[图片]";
    const mapped = trimmed.match(/^［附件：(.+?)\s*→\s*(.+)］$/);
    const plain = trimmed.match(/^［附件：(.+)］$/) || trimmed.match(/^- 附件：(.+)$/);
    const md = trimmed.match(/^- 附件：\[(.+?)\]\((.+)\)$/);
    if (image) {
      names.push(attachmentFromMatch("image", image[1] ?? ""));
      body.push(line);
    } else if (bareImage) {
      names.push(attachmentFromMatch("image", "图片"));
      body.push(line);
    } else if (mapped) {
      names.push(attachmentFromMatch("file", mapped[1] ?? "", mapped[2]));
    } else if (md) {
      names.push(attachmentFromMatch("file", md[1] ?? "", undefined, md[2]));
    } else if (plain) {
      names.push(attachmentFromMatch("file", plain[1] ?? ""));
    } else {
      body.push(line);
    }
  }
  return { body, names };
}

export function parsePlainExport(text: string): ImportedDraft[] {
  const chunks = text.replace(/\r\n/g, "\n").split(/————————+/);
  const drafts: ImportedDraft[] = [];
  for (const chunk of chunks) {
    const lines = chunk.split("\n");
    let date: string | null = null;
    let start = 0;
    for (let i = 0; i < lines.length; i += 1) {
      date = parseLongDateLine(lines[i] ?? "");
      if (date) {
        start = i + 1;
        break;
      }
    }
    if (!date) continue;
    const { weather, rest } = takeWeather(lines.slice(start));
    const { body, names } = stripAttachmentLines(rest);
    drafts.push({
      date,
      weather,
      html: paragraphsToHtml(body.join("\n").trim()),
      attachments: names,
    });
  }
  return drafts;
}

export function parseMarkdownExport(text: string): ImportedDraft[] {
  const source = text.replace(/\r\n/g, "\n");
  const parts = source.split(/^##\s+/m);
  const drafts: ImportedDraft[] = [];
  for (const part of parts) {
    const lines = part.split("\n");
    const date = parseLongDateLine(lines[0] ?? "");
    if (!date) continue;
    const { weather, rest } = takeWeather(lines.slice(1));
    const { body, names } = stripAttachmentLines(rest);
    drafts.push({
      date,
      weather,
      html: markdownToHtml(body.join("\n").trim()),
      attachments: names,
    });
  }
  return drafts;
}

function innerHtml(source: string, startTag: string, endTag: string): string | null {
  const lower = source.toLowerCase();
  const startNeedle = startTag.toLowerCase();
  const from = lower.indexOf(startNeedle);
  if (from < 0) return null;
  const gt = source.indexOf(">", from);
  if (gt < 0) return null;
  const end = lower.indexOf(endTag.toLowerCase(), gt + 1);
  if (end < 0) return null;
  return source.slice(gt + 1, end).trim();
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function attr(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, "i"));
  return match ? decodeEntities(match[1] ?? "") : null;
}

function basename(path: string): string {
  return path.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? path;
}

export function parseWebExport(html: string): ImportedDraft[] {
  const source = html.replace(/\r\n/g, "\n");
  const drafts: ImportedDraft[] = [];
  const articleRe = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  let match: RegExpExecArray | null;
  while ((match = articleRe.exec(source))) {
    const article = match[1] ?? "";
    const heading = innerHtml(article, "<h1", "</h1>") ?? "";
    const date = parseLongDateLine(decodeEntities(heading.replace(/<[^>]+>/g, "")));
    if (!date) continue;
    let weather = "";
    const weatherRe = /<p\b[^>]*class=["'][^"']*(?:weather|file)[^"']*["'][^>]*>([\s\S]*?)<\/p>/gi;
    let weatherMatch: RegExpExecArray | null;
    const fileAtts: ImportedAttachment[] = [];
    while ((weatherMatch = weatherRe.exec(article))) {
      const text = decodeEntities((weatherMatch[1] ?? "").replace(/<[^>]+>/g, "")).trim();
      if (text.startsWith("天气：") && !weather) {
        weather = text.slice(3).trim();
      } else if (text.startsWith("附件：")) {
        const fullTag = weatherMatch[0] ?? "";
        const href = attr(fullTag, "href");
        fileAtts.push(attachmentFromMatch("file", text.slice(3).trim(), href ? basename(href) : undefined, href ?? undefined));
      }
    }
    const body = innerHtml(article, '<div class="body"', "</div>")
      ?? innerHtml(article, "<div class='body'", "</div>")
      ?? paragraphsToHtml(decodeEntities(article.replace(/<[^>]+>/g, " ")));
    const imageAtts: ImportedAttachment[] = [];
    const imgRe = /<img\b[^>]*>/gi;
    let imgMatch: RegExpExecArray | null;
    while ((imgMatch = imgRe.exec(body))) {
      const tag = imgMatch[0] ?? "";
      const href = attr(tag, "src");
      const name = attr(tag, "alt") || "图片";
      imageAtts.push(attachmentFromMatch("image", name, href ? basename(href) : undefined, href ?? undefined));
    }
    drafts.push({
      date,
      weather,
      html: body,
      attachments: [...imageAtts, ...fileAtts],
    });
  }
  return drafts;
}

export function looksLikeCompleteBackup(name: string, text = "", _bytes?: Uint8Array | null): boolean {
  const lower = name.toLowerCase();
  if (lower.endsWith(".rijibu") || lower.endsWith(".rijibu.zip")) return true;
  const trimmed = text.trim();
  if (trimmed) {
    if (/\bkind\s*[=:]\s*rijibu-backup\b/i.test(trimmed)) return true;
    try {
      const parsed = JSON.parse(trimmed) as { kind?: string };
      if (parsed.kind === "rijibu-backup" || parsed.kind === "rijibu-backup-proto") return true;
    } catch {
      // not json
    }
  }
  return false;
}

export function parseReadableExport(name: string, text: string): ImportedDraft[] {
  const lower = name.toLowerCase();
  if (lower.endsWith(".html") || lower.endsWith(".htm") || text.includes("<article>")) return parseWebExport(text);
  if (lower.endsWith(".md") || text.startsWith("# 日记簿")) return parseMarkdownExport(text);
  return parsePlainExport(text);
}

function fileMatchesAttachment(file: { name: string }, att: ImportedAttachment): boolean {
  const fileName = file.name;
  if (att.exportName && (fileName === att.exportName || fileName === basename(att.exportName))) return true;
  if (att.href && fileName === basename(att.href)) return true;
  if (fileName === att.name) return true;
  return false;
}

export async function fillAttachmentData(drafts: ImportedDraft[], files: File[]): Promise<ImportedDraft[]> {
  const next: ImportedDraft[] = [];
  const used = new Set<File>();
  for (const draft of drafts) {
    const attachments: ImportedAttachment[] = [];
    for (const att of draft.attachments) {
      const found = files.find((file) => !used.has(file) && fileMatchesAttachment(file, att))
        ?? files.find((file) => fileMatchesAttachment(file, att));
      if (!found) {
        attachments.push(att);
        continue;
      }
      used.add(found);
      attachments.push({
        ...att,
        name: att.name || found.name,
        mime: found.type || att.mime,
        data: new Uint8Array(await found.arrayBuffer()),
      });
    }
    next.push({ ...draft, attachments });
  }
  return next;
}

export function formatConflictDates(dates: string[]): string {
  return dates.map((date) => formatMonthDay(date)).join("、");
}

export function entryHasContent(entry: Entry | undefined): boolean {
  return isEntryWritten(entry);
}

export function mergeImportedEntry(current: Entry | undefined, draft: ImportedDraft, mode: ImportConflictMode): Entry | null {
  const incoming = emptyEntry(draft.date);
  incoming.weather = draft.weather;
  incoming.html = draft.html;
  incoming.attachments = [];

  if (!current || !isEntryWritten(current) || mode === "replace") return incoming;
  if (mode === "skip") return null;

  const kept = { ...current, attachments: [...(current.attachments ?? [])] };
  const extra = draft.html.trim();
  if (extra) {
    kept.html = `${current.html || ""}<hr><p>下面是导回的另一份。</p>${extra}`;
  }
  if (!kept.weather.trim() && draft.weather.trim()) kept.weather = draft.weather;
  return kept;
}

export function rewriteImportedImages(html: string, attachments: { id: string; name: string; src: string; exportName?: string; href?: string }[]): string {
  let next = html;
  for (const att of attachments) {
    const img = `<img src="${att.src}" alt="${escapeHtml(att.name)}" data-attachment-id="${att.id}">`;
    const placeholders = [
      `［图片：${att.name}］`,
      `[图片：${att.name}]`,
    ];
    for (const mark of placeholders) {
      if (next.includes(mark)) next = next.split(mark).join(img);
    }
    if (att.href) {
      const escaped = att.href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      next = next.replace(new RegExp(`<img\\b[^>]*src=["']${escaped}["'][^>]*>`, "gi"), img);
    }
    if (att.exportName) {
      const escaped = att.exportName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      next = next.replace(new RegExp(`<img\\b[^>]*src=["'][^"']*${escaped}["'][^>]*>`, "gi"), img);
    }
  }
  return next;
}

export function summarizeImport(result: ImportApplyResult): string {
  const bits = [];
  if (result.added) bits.push(`新写入 ${result.added} 天`);
  if (result.replaced) bits.push(`替换了 ${result.replaced} 天`);
  if (result.kept) bits.push(`有 ${result.kept} 天先留了一份`);
  if (result.skipped) bits.push(`跳过了 ${result.skipped} 天`);
  return bits.length ? `已经导回。${bits.join("，")}。` : "没有需要写入的日记。";
}
