import { useMemo, useState } from "react";
import { formatLongDate } from "../lib/dates";
import { countChars, htmlToPlain, openingLine, snippetWithQuery } from "../lib/text";
import { weatherSearchText } from "../lib/weatherMarks";
import { isEntryWritten, type Entry } from "../lib/types";
import { DateField } from "./DateField";
import { IconClose } from "./Icons";

type Props = {
  entries: Record<string, Entry>;
  onJump: (date: string, query?: string) => void;
  onClose: () => void;
};

export function SearchPanel({ entries, onJump, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const results = useMemo(() => {
    const q = query.trim();
    return Object.values(entries)
      .filter((entry) => isEntryWritten(entry))
      .filter((entry) => (!from || entry.date >= from) && (!to || entry.date <= to))
      .map((entry) => {
        const hay = [htmlToPlain(entry.html), weatherSearchText(entry.weather ?? ""), entry.title].filter(Boolean).join("\n");
        const matched = !q || hay.toLowerCase().includes(q.toLowerCase());
        const snippet = q ? snippetWithQuery(hay, q) : null;
        return { entry, matched, snippet, chars: countChars(entry.html) };
      })
      .filter((item) => item.matched)
      .sort((a, b) => (a.entry.date < b.entry.date ? 1 : -1));
  }, [entries, query, from, to]);

  const emptyText = query || from || to ? "没有找到符合的日记。" : "写过的日记会出现在这里。";

  return (
    <aside className="side-panel" aria-label="搜索">
      <div className="panel-head">
        <h2>搜索</h2>
        <button type="button" className="icon-btn" aria-label="关闭搜索" onClick={onClose}>
          <IconClose />
        </button>
      </div>
      <div className="panel-body">
        <input
          className="search-box field-input"
          type="search"
          placeholder="搜索日记里的文字"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
        <div className="date-range date-range-cn">
          <DateField label="从" value={from} onChange={setFrom} />
          <DateField label="到" value={to} onChange={setTo} />
        </div>
        {results.length === 0 ? (
          <p className="empty-hint">{emptyText.includes("没有找到") ? "没有找到" : emptyText}</p>
        ) : (
          <ul className="result-list">
            {results.map(({ entry, snippet, chars }) => (
              <li key={entry.date}>
                <button type="button" className="result-item" onClick={() => onJump(entry.date, query.trim())}>
                  <div className="result-date">
                    {formatLongDate(entry.date)} · {chars} 字
                  </div>
                  <span className="result-title">{openingLine(entry.html, 40)}</span>
                  {snippet ? (
                    <div className="result-snippet">
                      {snippet.before}
                      <mark>{snippet.match}</mark>
                      {snippet.after}
                    </div>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
