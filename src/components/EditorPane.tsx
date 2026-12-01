
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Image from "@tiptap/extension-image";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle, FontSize } from "@tiptap/extension-text-style";
import { TableKit } from "@tiptap/extension-table";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatLongDate, formatMonthDay, formatClock } from "../lib/dates";
import { formatLunarDate } from "../lib/lunar";
import { EMOJI_GROUPS } from "../lib/emoji";
import { WEATHER_MARKS, composeWeather, parseWeather, weatherIconFor, weatherLabelFor } from "../lib/weatherMarks";
import { addAttachment, addAttachmentFromPath, openAttachment, pickAttachFiles } from "../lib/api";
import {
  applyPreviewSrc,
  bytesToBlobUrl,
  collectClipboardImages,
  countChars,
  formatSize,
  interpretAttachDialogPaths,
  invokeError,
  isMissingInvokeCommand,
  orphanImageAttachments,
  persistableHtml,
  shouldInsertAttachmentInBody,
  sniffImageMime,
} from "../lib/text";
import { saveStatusClass, saveStatusLabel } from "../lib/saveLifecycle";
import { type Attachment, type Entry, type LastYearHint, type SaveStatus, type Settings } from "../lib/types";
import { Dialog } from "./Dialog";
import {
  IconAlignCenter,
  IconAlignLeft,
  IconAlignRight,
  IconAttach,
  IconBold,
  IconBullet,
  IconDivider,
  IconEmoji,
  IconFile,
  IconItalic,
  IconNumbered,
  IconQuote,
  IconTable,
  IconWeather,
} from "./Icons";

const DiaryImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      alt: { default: null },
      "data-attachment-id": { default: null },
    };
  },
});


const FONT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32] as const;
const DEFAULT_FONT_SIZE = 18;

function parseSizePx(value: string | null | undefined): number | null {
  if (!value) return null;
  const n = parseFloat(value);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function selectionFontSizes(editor: Editor): Array<number | null> {
  const { from, to, empty } = editor.state.selection;
  if (empty || from === to) {
    const marked = parseSizePx(editor.getAttributes("textStyle").fontSize as string | undefined);
    return [marked];
  }
  const sizes: Array<number | null> = [];
  editor.state.doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return;
    const mark = node.marks.find((item) => item.type.name === "textStyle");
    sizes.push(parseSizePx((mark?.attrs.fontSize as string | undefined) ?? null));
  });
  return sizes.length ? sizes : [null];
}

function currentFontSize(editor: Editor | null): number | null {
  if (!editor) return DEFAULT_FONT_SIZE;
  const sizes = selectionFontSizes(editor);
  const unique = new Set(sizes.map((item) => item ?? "default"));
  if (unique.size > 1) return null;
  const only = sizes[0];
  if (only != null) return only;
  const pos = editor.state.selection.$from.pos;
  const dom = editor.view.domAtPos(pos);
  const node = dom.node.nodeType === Node.TEXT_NODE ? dom.node.parentElement : (dom.node as Element);
  const computed = node ? parseSizePx(getComputedStyle(node).fontSize) : null;
  return computed ?? DEFAULT_FONT_SIZE;
}

function applyFontSize(editor: Editor, size: number) {
  const inHeading = editor.isActive("heading");
  if (size === DEFAULT_FONT_SIZE && !inHeading) {
    editor.chain().focus().unsetFontSize().run();
    return;
  }
  editor.chain().focus().setFontSize(`${size}px`).run();
}

type Props = {
  date: string;
  today: string;
  entry: Entry;
  previewUrls: Record<string, string>;
  settings: Settings;
  saveStatus: SaveStatus;
  highlightQuery?: string;
  bodyNonce?: number;
  lastYearHint: LastYearHint | null;
  onOpenLastYear: () => void;
  onPatch: (patch: Partial<Entry>) => void;
  onComposition: (composing: boolean) => void;
  onAttachmentAdded: (date: string, att: Attachment, preview?: Uint8Array) => void;
  onRemoveAttachment: (att: Attachment) => Promise<void>;
};

export function EditorPane({
  date,
  today,
  entry,
  previewUrls,
  settings,
  saveStatus,
  highlightQuery,
  bodyNonce = 0,
  lastYearHint,
  onOpenLastYear,
  onPatch,
  onComposition,
  onAttachmentAdded,
  onRemoveAttachment,
}: Props) {
  const onPatchRef = useRef(onPatch);
  const onCompositionRef = useRef(onComposition);
  onPatchRef.current = onPatch;
  onCompositionRef.current = onComposition;
  const [pendingRemove, setPendingRemove] = useState<Attachment | null>(null);
  const [isBackfill, setIsBackfill] = useState(false);
  const [attachErr, setAttachErr] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const [sizeOpen, setSizeOpen] = useState(false);
  const [pendingDeleteTable, setPendingDeleteTable] = useState(false);
  const emojiWrapRef = useRef<HTMLDivElement>(null);
  const weatherWrapRef = useRef<HTMLDivElement>(null);
  const sizeWrapRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const insertImagesRef = useRef<(files: File[]) => Promise<void>>(async () => {});
  const onRemoveAttachmentRef = useRef(onRemoveAttachment);
  onRemoveAttachmentRef.current = onRemoveAttachment;
  const removingIdsRef = useRef(new Set<string>());
  const lastPasteRef = useRef({ key: "", at: 0 });
  const [, setTick] = useState(0);
  const entryRef = useRef(entry);
  entryRef.current = entry;

  const syncOrphansRef = useRef<(html: string) => void>(() => {});
  syncOrphansRef.current = (html: string) => {
    const orphans = orphanImageAttachments(entryRef.current.attachments, html);
    for (const att of orphans) {
      if (removingIdsRef.current.has(att.id)) continue;
      removingIdsRef.current.add(att.id);
      void Promise.resolve(onRemoveAttachmentRef.current(att)).finally(() => {
        removingIdsRef.current.delete(att.id);
      });
    }
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2] },
        codeBlock: false,
        code: false,
        strike: false,
      }),
      Placeholder.configure({
        placeholder: "有想记的事，就写在这里",
      }),
      DiaryImage.configure({
        allowBase64: false,
      }),
      TextAlign.configure({
        types: ["heading", "paragraph"],
      }),
      TextStyle,
      FontSize,
      TableKit.configure({
        table: { resizable: false, renderWrapper: true },
      }),
    ],
    content: applyPreviewSrc(entry.html || "", previewUrls) || "",
    editorProps: {
      attributes: { class: "diary-editor", spellcheck: "false" },
      handleDOMEvents: {
        compositionstart: () => {
          onCompositionRef.current(true);
          return false;
        },
        compositionend: () => {
          onCompositionRef.current(false);
          return false;
        },
      },
      handlePaste: (_view, event) => {
        const files = collectClipboardImages(event.clipboardData);
        if (!files.length) return false;
        event.preventDefault();
        event.stopPropagation();
        const key = files.map((file) => `${file.name}:${file.size}`).join("|");
        const now = Date.now();
        if (key && key === lastPasteRef.current.key && now - lastPasteRef.current.at < 500) {
          return true;
        }
        lastPasteRef.current = { key, at: now };
        void insertImagesRef.current(files);
        return true;
      },
    },
    onUpdate: ({ editor: current }) => {
      const html = persistableHtml(current.getHTML());
      onPatchRef.current({ html });
      syncOrphansRef.current(html);
    },
  });

  useEffect(() => {
    if (!editor) return;
    const bump = () => setTick((n) => n + 1);
    editor.on("transaction", bump);
    editor.on("selectionUpdate", bump);
    return () => {
      editor.off("transaction", bump);
      editor.off("selectionUpdate", bump);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const current = entryRef.current;
    const html = applyPreviewSrc(current.html || "", previewUrls);
    editor.commands.setContent(html || "", { emitUpdate: false });
    syncOrphansRef.current(persistableHtml(editor.getHTML() || current.html || ""));
    setIsBackfill(date < today);
    setEmojiOpen(false);
    setWeatherOpen(false);
    setSizeOpen(false);
    requestAnimationFrame(() => {
      editor.commands.focus("end", { scrollIntoView: true });
      if (highlightQuery && highlightQuery.trim()) {
        scrollToQuery(editor.view.dom as HTMLElement, highlightQuery.trim());
      }
    });
    // previewUrls is read at the moment the day changes; live preview updates happen in the next effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, editor, today, highlightQuery, bodyNonce]);

  useEffect(() => {
    if (!emojiOpen && !weatherOpen && !sizeOpen) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (emojiOpen && emojiWrapRef.current && !emojiWrapRef.current.contains(target)) setEmojiOpen(false);
      if (weatherOpen && weatherWrapRef.current && !weatherWrapRef.current.contains(target)) setWeatherOpen(false);
      if (sizeOpen && sizeWrapRef.current && !sizeWrapRef.current.contains(target)) setSizeOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setEmojiOpen(false);
        setWeatherOpen(false);
        setSizeOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [emojiOpen, weatherOpen, sizeOpen]);

  function insertEmoji(emoji: string) {
    if (!editor) return;
    editor.chain().focus().insertContent(emoji).run();
    setEmojiOpen(false);
  }

  const weather = parseWeather(entry.weather ?? "");
  const weatherIcon = weatherIconFor(weather.mark);

  function patchWeather(mark: string, note: string) {
    onPatch({ weather: composeWeather(mark, note) });
  }

  function pickWeatherMark(mark: string) {
    const nextMark = weather.mark === mark ? "" : mark;
    patchWeather(nextMark, weather.note);
    setWeatherOpen(false);
  }

  useEffect(() => {
    if (!editor) return;
    const root = editor.view.dom as HTMLElement;
    root.querySelectorAll("img[data-attachment-id]").forEach((img) => {
      const id = img.getAttribute("data-attachment-id");
      if (id && previewUrls[id]) {
        const el = img as HTMLImageElement;
        if (el.src !== previewUrls[id]) el.src = previewUrls[id];
      }
    });
  }, [editor, previewUrls]);

  const chars = settings.showWordCount ? countChars(entry.html) : null;

  async function addImageFiles(files: File[]) {
    if (!editor || !files.length) return;
    setAttachErr("");
    let notice = "";
    for (const file of files) {
      const insertAt = editor.state.selection.from;
      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        if (buf.byteLength > 12 * 1024 * 1024) {
          notice = "这张图有点大，没有加进去。";
          continue;
        }
        const sniffed = sniffImageMime(file.name, buf, file.type);
        if (!sniffed) {
          notice = "这种格式暂时加不进去。";
          continue;
        }
        const name = file.name && file.name.trim() ? file.name : "粘贴的图片";
        const result = await addAttachment(date, name, sniffed, buf);
        const att: Attachment = {
          id: result.meta.id,
          name: result.meta.name,
          mime: result.meta.mime,
          size: result.meta.size,
          kind: result.meta.kind,
        };
        const preview = result.preview ? new Uint8Array(result.preview) : undefined;
        if (att.kind === "image" || sniffed) {
          const src = preview
            ? bytesToBlobUrl(preview, att.mime || sniffed || "image/jpeg")
            : `attachment:${att.id}`;
          editor
            .chain()
            .focus()
            .setTextSelection(insertAt)
            .setImage({ src, alt: att.name, "data-attachment-id": att.id } as never)
            .run();
          onPatchRef.current({ html: persistableHtml(editor.getHTML()) });
        } else {
          notice = "这种格式暂时加不进去。";
        }
        onAttachmentAdded(date, att, preview);
      } catch (err) {
        notice = invokeError(err) || "这种格式暂时加不进去。";
      }
    }
    if (notice) setAttachErr(notice);
  }
  insertImagesRef.current = addImageFiles;

  function applyAddedAttachment(
    att: Attachment,
    preview: Uint8Array | undefined,
    insertAt: number,
  ) {
    if (!editor) return;
    if (shouldInsertAttachmentInBody(att.kind)) {
      const src = preview
        ? bytesToBlobUrl(preview, att.mime || "image/jpeg")
        : `attachment:${att.id}`;
      editor
        .chain()
        .focus()
        .setTextSelection(insertAt)
        .setImage({ src, alt: att.name, "data-attachment-id": att.id } as never)
        .run();
      onPatchRef.current({ html: persistableHtml(editor.getHTML()) });
    }
    onAttachmentAdded(date, att, preview);
  }

  async function attachFromPaths(paths: string[]) {
    if (!editor || !paths.length) return;
    setAttachErr("");
    let notice = "";
    for (const path of paths) {
      const insertAt = editor.state.selection.from;
      try {
        const result = await addAttachmentFromPath(date, path);
        const att: Attachment = {
          id: result.meta.id,
          name: result.meta.name,
          mime: result.meta.mime,
          size: result.meta.size,
          kind: result.meta.kind,
        };
        const preview = result.preview ? new Uint8Array(result.preview) : undefined;
        applyAddedAttachment(att, preview, insertAt);
      } catch (err) {
        notice = invokeError(err) || "这份文件没有加进去，请再试一次。";
      }
    }
    if (notice) setAttachErr(notice);
  }

  async function attachPickedFiles(list: FileList | File[]) {
    if (!editor) return;
    const files = Array.from(list);
    if (!files.length) return;
    setAttachErr("");
    let notice = "";
    for (const file of files) {
      const insertAt = editor.state.selection.from;
      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        if (buf.byteLength > 30 * 1024 * 1024) {
          notice = "这份文件有点大，没有加进去。";
          continue;
        }
        const sniffed = sniffImageMime(file.name, buf, file.type);
        const mime = sniffed || file.type || "application/octet-stream";
        const result = await addAttachment(date, file.name, mime, buf);
        const att: Attachment = {
          id: result.meta.id,
          name: result.meta.name,
          mime: result.meta.mime,
          size: result.meta.size,
          kind: result.meta.kind,
        };
        const preview = result.preview ? new Uint8Array(result.preview) : undefined;
        applyAddedAttachment(att, preview, insertAt);
      } catch (err) {
        notice = invokeError(err) || "这份文件没有加进去，请再试一次。";
      }
    }
    if (notice) setAttachErr(notice);
  }

  async function onAttachClick() {
    setAttachErr("");
    try {
      const paths = await pickAttachFiles();
      if (interpretAttachDialogPaths(paths) === "cancel" || !paths) return;
      await attachFromPaths(paths);
      return;
    } catch (err) {
      if (!isMissingInvokeCommand(err, "pick_attach_files")) {
        setAttachErr(invokeError(err) || "这份文件没有加进去，请再试一次。");
        return;
      }
    }
    const input = fileRef.current;
    if (!input) {
      setAttachErr("这份文件没有加进去，请再试一次。");
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      const files = input.files;
      if (!files || !files.length) return;
      settled = true;
      window.removeEventListener("focus", onFocus);
      input.removeEventListener("change", onChange);
      void attachPickedFiles(files);
      input.value = "";
    };
    const onChange = () => finish();
    const onFocus = () => {
      window.setTimeout(finish, 0);
    };
    input.addEventListener("change", onChange, { once: true });
    window.addEventListener("focus", onFocus, { once: true });
    input.click();
  }

  async function handleOpenAttachment(id: string) {
    try {
      await openAttachment(id);
    } catch (err) {
      setAttachErr(invokeError(err) || "这份附件打不开。");
    }
  }

  async function confirmRemove() {
    if (!pendingRemove || !editor) return;
    const att = pendingRemove;
    setPendingRemove(null);
    try {
      await onRemoveAttachment(att);
      if (shouldInsertAttachmentInBody(att.kind)) {
        const nextHtml = persistableHtml(editor.getHTML()).replace(
          new RegExp(`<img[^>]*data-attachment-id="${att.id}"[^>]*>`, "g"),
          "",
        );
        editor.commands.setContent(applyPreviewSrc(nextHtml, previewUrls), { emitUpdate: false });
        onPatch({ html: nextHtml });
      }
    } catch (err) {
      setAttachErr(invokeError(err));
    }
  }

  const writtenLabel = formatTimestamps(entry.createdAt, entry.updatedAt);
  const saveLabel = saveStatusLabel(saveStatus);

  return (
    <section className="editor-pane" aria-label="写作区">
      <div className="editor-scroll">
        <div className="editor-inner">
          <div className="editor-head">
            <div className="date-line-row">
              <div className="date-line-main">
                <h1 className="date-line">{formatLongDate(date)}</h1>
                {settings.showLunar ? (
                  <span className="lunar-date">{formatLunarDate(date)}</span>
                ) : null}
              </div>
              <div className="weather-field" ref={weatherWrapRef}>
                <button
                  type="button"
                  className={`weather-pick-btn${weatherOpen ? " is-on" : ""}${weatherIcon ? " is-selected" : " is-empty"}`}
                  aria-label={weather.mark ? weatherLabelFor(weather.mark) : "选择天气"}
                  aria-expanded={weatherOpen}
                  onClick={() => {
                    setEmojiOpen(false);
                    setSizeOpen(false);
                    setWeatherOpen((open) => !open);
                  }}
                >
                  {weatherIcon ? (
                    <>
                      <img src={weatherIcon} alt="" width={36} height={36} />
                      <span className="weather-pick-label">{weatherLabelFor(weather.mark)}</span>
                    </>
                  ) : (
                    <IconWeather />
                  )}
                </button>
                {weatherOpen ? (
                  <div className="weather-picker" role="dialog" aria-label="选择天气">
                    {WEATHER_MARKS.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        className={`weather-opt${weather.mark === item.mark ? " is-on" : ""}`}
                        onClick={() => pickWeatherMark(item.mark)}
                        aria-label={item.label}
                        aria-pressed={weather.mark === item.mark}
                      >
                        <img src={item.icon} alt="" width={36} height={36} />
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
            {isBackfill ? <div className="backfill-tag">补写 {formatMonthDay(date)}</div> : null}
            {lastYearHint ? (
              <button type="button" className="on-this-day" onClick={onOpenLastYear}>
                去年的今天写过：{lastYearHint.opening}
              </button>
            ) : null}

            <div className="toolbar" role="toolbar" aria-label="文字格式">
              <ToolBtn label="粗体" active={editor?.isActive("bold")} onClick={() => editor?.chain().focus().toggleBold().run()}>
                <IconBold />
              </ToolBtn>
              <ToolBtn label="斜体" active={editor?.isActive("italic")} onClick={() => editor?.chain().focus().toggleItalic().run()}>
                <IconItalic />
              </ToolBtn>
              <span className="tb-sep" />
              <div className="size-wrap" ref={sizeWrapRef}>
                <ToolBtn
                  label="字号"
                  active={sizeOpen}
                  onClick={() => {
                    setEmojiOpen(false);
                    setWeatherOpen(false);
                    setSizeOpen((open) => !open);
                  }}
                >
                  <span className="size-btn-label">{currentFontSize(editor) ?? "—"}</span>
                </ToolBtn>
                {sizeOpen ? (
                  <div className="size-panel" role="listbox" aria-label="字号">
                    {FONT_SIZES.map((size) => (
                      <button
                        key={size}
                        type="button"
                        role="option"
                        aria-selected={currentFontSize(editor) === size}
                        className={`size-opt${currentFontSize(editor) === size ? " is-on" : ""}`}
                        style={{ fontSize: `${size}px` }}
                        onClick={() => {
                          if (!editor) return;
                          applyFontSize(editor, size);
                          setSizeOpen(false);
                        }}
                      >
                        {size}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <span className="tb-sep" />
              <ToolBtn label="条目列表" active={editor?.isActive("bulletList")} onClick={() => editor?.chain().focus().toggleBulletList().run()}>
                <IconBullet />
              </ToolBtn>
              <ToolBtn
                label="编号列表"
                active={editor?.isActive("orderedList")}
                onClick={() => editor?.chain().focus().toggleOrderedList().run()}
              >
                <IconNumbered />
              </ToolBtn>
              <ToolBtn label="引用" active={editor?.isActive("blockquote")} onClick={() => editor?.chain().focus().toggleBlockquote().run()}>
                <IconQuote />
              </ToolBtn>
              <ToolBtn label="分隔线" onClick={() => editor?.chain().focus().setHorizontalRule().run()}>
                <IconDivider />
              </ToolBtn>
              <span className="tb-sep" />
              <ToolBtn
                label="靠左对齐"
                active={
                  editor?.isActive({ textAlign: "left" }) ||
                  (Boolean(editor) &&
                    !editor?.isActive({ textAlign: "center" }) &&
                    !editor?.isActive({ textAlign: "right" }) &&
                    !editor?.isActive("table"))
                }
                onClick={() => editor?.chain().focus().setTextAlign("left").run()}
              >
                <IconAlignLeft />
              </ToolBtn>
              <ToolBtn label="居中对齐" active={editor?.isActive({ textAlign: "center" })} onClick={() => editor?.chain().focus().setTextAlign("center").run()}>
                <IconAlignCenter />
              </ToolBtn>
              <ToolBtn label="靠右对齐" active={editor?.isActive({ textAlign: "right" })} onClick={() => editor?.chain().focus().setTextAlign("right").run()}>
                <IconAlignRight />
              </ToolBtn>
              <span className="tb-sep" />
              <div className="emoji-wrap" ref={emojiWrapRef}>
                <ToolBtn
                  label="插入表情"
                  active={emojiOpen}
                  onClick={() => {
                    setWeatherOpen(false);
                    setSizeOpen(false);
                    setEmojiOpen((open) => !open);
                  }}
                >
                  <IconEmoji />
                  表情
                </ToolBtn>
                {emojiOpen ? <EmojiPanel onPick={insertEmoji} /> : null}
              </div>
              <ToolBtn
                label="插入一张三行三列的表格"
                active={editor?.isActive("table")}
                onClick={() => {
                  setEmojiOpen(false);
                  setWeatherOpen(false);
                  setSizeOpen(false);
                  editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: false }).run();
                }}
              >
                <IconTable />
                表格
              </ToolBtn>
              <ToolBtn
                label="附加照片或文件。导入照片时，默认会去掉拍摄位置等信息。"
                onClick={() => void onAttachClick()}
              >
                <IconAttach />
                附加
              </ToolBtn>
              <input
                ref={fileRef}
                className="hidden-input"
                type="file"
                multiple
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => {
                  const files = event.target.files;
                  if (files && files.length) void attachPickedFiles(files);
                  event.target.value = "";
                }}
              />
            </div>
            {editor?.isActive("table") ? (
              <div className="table-tools" role="toolbar" aria-label="表格">
                <button type="button" className="linkish" onClick={() => editor.chain().focus().addRowAfter().run()}>
                  加一行
                </button>
                <button type="button" className="linkish" onClick={() => editor.chain().focus().addColumnAfter().run()}>
                  加一列
                </button>
                <button type="button" className="linkish" onClick={() => editor.chain().focus().deleteRow().run()}>
                  删去这一行
                </button>
                <button type="button" className="linkish" onClick={() => editor.chain().focus().deleteColumn().run()}>
                  删去这一列
                </button>
                <button type="button" className="linkish danger" onClick={() => setPendingDeleteTable(true)}>
                  去掉这张表
                </button>
              </div>
            ) : null}
          </div>

          {attachErr ? (
            <p className="editor-notice" role="status">
              {attachErr}
              <button type="button" className="linkish" onClick={() => setAttachErr("")}>
                好
              </button>
            </p>
          ) : null}

          <EditorContent editor={editor} />

          {entry.attachments.length > 0 ? (
            <div className="file-list">
              <div className="file-list-label">附在这篇日记里的文件</div>
              {entry.attachments.map((att) => (
                <div key={att.id} className="file-chip">
                  {att.kind === "image" ? <span aria-hidden="true">图</span> : <IconFile />}
                  <span className="name">{att.name}</span>
                  <span className="meta">{formatSize(att.size)}</span>
                  <div className="chip-actions">
                    <button type="button" className="linkish" onClick={() => void handleOpenAttachment(att.id)}>
                      打开
                    </button>
                    <button type="button" className="linkish danger" onClick={() => setPendingRemove(att)}>
                      去掉
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div className="editor-footer">
            <span>{writtenLabel}</span>
            <span>
              {chars !== null ? <span>{chars} 字</span> : null}
              {chars !== null && saveLabel ? " · " : null}
              {saveLabel ? <span className={saveStatusClass(saveStatus)}>{saveLabel}</span> : null}
            </span>
          </div>
        </div>
      </div>

      {pendingDeleteTable ? (
        <Dialog
          title="去掉这张表？"
          confirmLabel="去掉"
          danger
          onCancel={() => setPendingDeleteTable(false)}
          onConfirm={() => {
            editor?.chain().focus().deleteTable().run();
            setPendingDeleteTable(false);
          }}
        >
          <p>这张表和里面已经写的内容会一起去掉。</p>
        </Dialog>
      ) : null}

      {pendingRemove ? (
        <Dialog
          title="去掉这份附件？"
          confirmLabel="去掉"
          danger
          onCancel={() => setPendingRemove(null)}
          onConfirm={() => void confirmRemove()}
        >
          <p>要从这篇日记里去掉「{pendingRemove.name}」吗？去掉后，写作区里对应的图片也会一起拿走。</p>
        </Dialog>
      ) : null}
    </section>
  );
}

function ToolBtn({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className={`tb-btn${active ? " is-on" : ""}`} aria-label={label} aria-pressed={active} onClick={onClick}>
      {children}
    </button>
  );
}

function formatTimestamps(createdAt: string | null, updatedAt: string | null): string {
  if (!createdAt) return "";
  const created = formatClock(createdAt);
  if (!updatedAt || formatClock(updatedAt) === created) return `写于 ${created}`;
  return `写于 ${created} · 更新于 ${formatClock(updatedAt)}`;
}

function scrollToQuery(root: HTMLElement, query: string) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const q = query.toLowerCase();
  let node = walker.nextNode();
  while (node) {
    const text = node.textContent ?? "";
    const idx = text.toLowerCase().indexOf(q);
    if (idx >= 0 && node.parentElement) {
      node.parentElement.scrollIntoView({ block: "center", behavior: "smooth" });
      const range = document.createRange();
      range.setStart(node, idx);
      range.setEnd(node, Math.min(text.length, idx + query.length));
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      return;
    }
    node = walker.nextNode();
  }
}

function EmojiPanel({ onPick }: { onPick: (emoji: string) => void }) {
  return (
    <div className="emoji-panel" role="dialog" aria-label="选择表情">
      {EMOJI_GROUPS.map((group) => (
        <div key={group.name} className="emoji-group">
          <div className="emoji-group-name">{group.name}</div>
          <div className="emoji-grid">
            {group.marks.map((mark) => (
              <button
                key={mark}
                type="button"
                className="emoji-btn"
                onClick={() => onPick(mark)}
                aria-label={`插入表情 ${mark}`}
              >
                {mark}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
