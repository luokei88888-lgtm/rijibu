function cellText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function extractTableRows(tableHtml: string): string[][] {
  const rows: string[][] = [];
  const rowMatches = tableHtml.matchAll(/<tr[\s\S]*?<\/tr>/gi);
  for (const row of rowMatches) {
    const cells: string[] = [];
    const cellMatches = row[0].matchAll(/<(td|th)[^>]*>([\s\S]*?)<\/\1>/gi);
    for (const cell of cellMatches) {
      cells.push(cellText(cell[2] ?? ""));
    }
    if (cells.length) rows.push(cells);
  }
  return rows;
}

export function htmlTablesToPlain(html: string): string {
  return html.replace(/<table[\s\S]*?<\/table>/gi, (table) => {
    const rows = extractTableRows(table)
      .map((row) => {
        const next = [...row];
        while (next.length && !next[next.length - 1]) next.pop();
        return next;
      })
      .filter((row) => row.some((cell) => cell));
    if (!rows.length) return "\n";
    return "\n" + rows.map((row) => row.join(" | ")).join("\n") + "\n";
  });
}

export function htmlToPlain(html: string): string {
  const withBreaks = htmlTablesToPlain(html)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/h[12]>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<\/blockquote>/gi, "\n")
    .replace(/<hr\s*\/?>/gi, "\n");
  const tmp = document.createElement("div");
  tmp.innerHTML = withBreaks;
  const text = tmp.textContent ?? tmp.innerText ?? "";
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function countChars(html: string): number {
  return htmlToPlain(html).replace(/\s+/g, "").length;
}

export function openingLine(html: string, max = 36): string {
  const body = htmlToPlain(html).replace(/\n+/g, " ").trim();
  if (body) return clip(body, max);
  return "（无文字）";
}

export function clip(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, max).join("")}…`;
}

export function snippetWithQuery(
  text: string,
  query: string,
  radius = 28,
): { before: string; match: string; after: string } | null {
  const hay = text.replace(/\s+/g, " ").trim();
  if (!query.trim()) return null;
  const index = hay.toLowerCase().indexOf(query.trim().toLowerCase());
  if (index < 0) return null;
  const start = Math.max(0, index - radius);
  const end = Math.min(hay.length, index + query.trim().length + radius);
  return {
    before: (start > 0 ? "…" : "") + hay.slice(start, index),
    match: hay.slice(index, index + query.trim().length),
    after: hay.slice(index + query.trim().length, end) + (end < hay.length ? "…" : ""),
  };
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} 字节`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}


const IMAGE_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jpe: "image/jpeg",
  jfif: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  dib: "image/bmp",
};

function mimeFromMagic(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 6) {
    const head = String.fromCharCode(...bytes.slice(0, 6));
    if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  return null;
}

/** Windows file pickers often leave file.type empty; use magic bytes or the file name. */
export function sniffImageMime(name: string, bytes: Uint8Array, declaredType?: string): string | null {
  const declared = (declaredType || "").trim().toLowerCase();
  if (declared.startsWith("image/") && declared !== "image/*") {
    if (declared === "image/jpg" || declared === "image/pjpeg" || declared === "image/x-jpeg") {
      return "image/jpeg";
    }
    if (declared === "image/x-png") return "image/png";
    if (declared === "image/x-bmp" || declared === "image/x-ms-bmp") return "image/bmp";
    return declared;
  }
  const fromBytes = mimeFromMagic(bytes);
  if (fromBytes) return fromBytes;
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return IMAGE_EXT[ext] ?? null;
}

function looksLikeImageFile(file: File): boolean {
  const declared = (file.type || "").trim().toLowerCase();
  if (declared.startsWith("image/") && declared !== "image/*") return true;
  if (declared && declared !== "application/octet-stream" && !declared.startsWith("image/")) {
    return false;
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (IMAGE_EXT[ext]) return true;
  if (file.name.includes(".") && ext && !IMAGE_EXT[ext]) return false;
  return !declared || declared === "application/octet-stream" || declared === "image/*";
}

/** Collect image files from a paste or drop, in the order they appear, without duplicates.
 *  Windows often leaves file.type empty, so the name and a later magic-byte sniff also count. */
export function collectClipboardImages(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  const files: File[] = [];
  const seen = new Set<string>();
  const push = (file: File | null) => {
    if (!file || !looksLikeImageFile(file)) return;
    // Name + size only: Windows often lists the same paste in both items and files,
    // with a different type or lastModified, which used to insert the picture twice.
    const key = `${file.name}:${file.size}`;
    if (seen.has(key)) return;
    seen.add(key);
    files.push(file);
  };
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file") push(item.getAsFile());
  }
  // data.files is usually a duplicate of the file items. Only use it as a fallback
  // (some pastes expose the image only on the files list).
  if (files.length) return files;
  for (const file of Array.from(data.files ?? [])) push(file);
  return files;
}

export function attachmentIdsInHtml(html: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const re = /data-attachment-id=["']([^"']+)["']/gi;
  for (const match of html.matchAll(re)) {
    const id = match[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

export function orphanImageAttachments<T extends { id: string; kind: string }>(
  attachments: T[],
  html: string,
): T[] {
  const present = new Set(attachmentIdsInHtml(html));
  return attachments.filter((att) => att.kind === "image" && !present.has(att.id));
}

export function persistableHtml(html: string): string {
  const tmp = document.createElement("div");
  tmp.innerHTML = html;
  tmp.querySelectorAll("img").forEach((img) => {
    const id = img.getAttribute("data-attachment-id");
    if (id) {
      img.setAttribute("src", `attachment:${id}`);
    }
  });
  return tmp.innerHTML;
}

export function applyPreviewSrc(html: string, urls: Record<string, string>): string {
  const tmp = document.createElement("div");
  tmp.innerHTML = html;
  tmp.querySelectorAll("img").forEach((img) => {
    const id = img.getAttribute("data-attachment-id");
    if (id && urls[id]) {
      img.setAttribute("src", urls[id]);
    }
  });
  return tmp.innerHTML;
}

export function bytesToBlobUrl(bytes: number[] | Uint8Array, mime: string): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const blob = new Blob([arr as BlobPart], { type: mime || "application/octet-stream" });
  return URL.createObjectURL(blob);
}

export function invokeError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return "出了一点问题，请再试一次。";
}


export function interpretAttachDialogPaths(paths: string[] | null | undefined): "cancel" | "picked" {
  if (!paths || paths.length === 0) return "cancel";
  return "picked";
}

export function shouldInsertAttachmentInBody(kind: string): boolean {
  return kind === "image";
}

export function isMissingInvokeCommand(err: unknown, command: string): boolean {
  const text = invokeError(err).toLowerCase();
  const name = command.toLowerCase();
  return (
    text.includes("unknown command") ||
    text.includes("command not found") ||
    (text.includes("not found") && text.includes(name))
  );
}
