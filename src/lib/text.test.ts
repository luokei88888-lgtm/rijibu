import {
  attachmentIdsInHtml,
  collectClipboardImages,
  interpretAttachDialogPaths,
  isMissingInvokeCommand,
  orphanImageAttachments,
  shouldInsertAttachmentInBody,
} from "./text.ts";

function assert(cond: unknown, message: string): void {
  if (!cond) throw new Error(message);
}

function fakeFile(name: string, bytes: number[], type: string, lastModified = 1): File {
  return new File([new Uint8Array(bytes)], name, { type, lastModified });
}

function fakeClipboard(opts: { items?: File[]; files?: File[] }): DataTransfer {
  const items = (opts.items ?? []).map((file) => ({
    kind: "file" as const,
    type: file.type,
    getAsFile: () => file,
  }));
  const files = opts.files ?? [];
  return { items, files } as unknown as DataTransfer;
}

function run() {
  const bytes = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4];
  const fromItems = fakeFile("image.jpg", bytes, "image/jpeg", 100);
  const fromFiles = fakeFile("image.jpg", bytes, "", 200);

  const once = collectClipboardImages(fakeClipboard({ items: [fromItems], files: [fromFiles] }));
  assert(once.length === 1, `expected 1 file when items and files overlap, got ${once.length}`);
  assert(once[0] === fromItems, "should keep the items list entry and ignore the files duplicate");

  const onlyFiles = collectClipboardImages(fakeClipboard({ files: [fromFiles] }));
  assert(onlyFiles.length === 1, `expected fallback to data.files, got ${onlyFiles.length}`);

  const first = fakeFile("a.png", [0x89, 0x50, 0x4e, 0x47, 1], "image/png", 1);
  const second = fakeFile("b.png", [0x89, 0x50, 0x4e, 0x47, 1, 2], "image/png", 1);
  const two = collectClipboardImages(fakeClipboard({ items: [first, second] }));
  assert(two.length === 2, `expected 2 different images, got ${two.length}`);

  const text = fakeFile("note.txt", [1, 2, 3], "text/plain", 1);
  const ignored = collectClipboardImages(fakeClipboard({ items: [text], files: [text] }));
  assert(ignored.length === 0, "non-image paste must not be collected");

  const emptyType = fakeFile("photo.jpg", bytes, "", 1);
  const sniffed = collectClipboardImages(fakeClipboard({ files: [emptyType] }));
  assert(sniffed.length === 1, "Windows empty file.type with an image name should still count");

  const html = `<p>hi</p><img src="attachment:a1" data-attachment-id="a1"><p></p>`;
  assert(attachmentIdsInHtml(html).join(",") === "a1", "should find attachment id in html");
  const attachments = [
    { id: "a1", kind: "image" },
    { id: "a2", kind: "image" },
    { id: "f1", kind: "file" },
  ];
  const orphans = orphanImageAttachments(attachments, html);
  assert(orphans.length === 1 && orphans[0].id === "a2", "only the missing image should be an orphan");
  const none = orphanImageAttachments(attachments, `<img data-attachment-id="a1"><img data-attachment-id="a2">`);
  assert(none.length === 0, "images still in the body must be kept");
  const filesStay = orphanImageAttachments(attachments, "<p>no images</p>");
  assert(filesStay.length === 2 && filesStay.every((a) => a.kind === "image"), "file attachments must not be treated as orphans");

  assert(interpretAttachDialogPaths(null) === "cancel", "null dialog result is a cancel");
  assert(interpretAttachDialogPaths([]) === "cancel", "empty path list is a cancel");
  assert(interpretAttachDialogPaths(["C:\\desk\\photo.png"]) === "picked", "a chosen path is a pick");
  assert(shouldInsertAttachmentInBody("image") === true, "images go into the body");
  assert(shouldInsertAttachmentInBody("file") === false, "docx and other files stay on the list only");
  assert(isMissingInvokeCommand("command pick_attach_files not found", "pick_attach_files"), "unknown command should be recognized");
  assert(!isMissingInvokeCommand("找不到这份文件。", "pick_attach_files"), "a real attach error must not be treated as a missing command");

  console.log("text.test.ts: all checks passed");
}

run();
