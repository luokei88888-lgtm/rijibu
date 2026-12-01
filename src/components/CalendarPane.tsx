import { formatMonthTitle, isFutureKey, monthCells, parseDateKey, shiftMonth } from "../lib/dates";
import { isEntryWritten, type Entry } from "../lib/types";
import { IconChevron } from "./Icons";

const DOW = ["一", "二", "三", "四", "五", "六", "日"];

type Props = {
  open: boolean;
  year: number;
  month0: number;
  selected: string;
  today: string;
  entries: Record<string, Entry>;
  onMonthChange: (year: number, month0: number) => void;
  onSelect: (date: string) => void;
};

export function CalendarPane({
  open,
  year,
  month0,
  selected,
  today,
  entries,
  onMonthChange,
  onSelect,
}: Props) {
  const cells = monthCells(year, month0);
  const todayDate = parseDateKey(today);

  return (
    <aside className={`calendar-pane${open ? " is-open" : ""}`} aria-label="月历">
      <div className="cal-toolbar">
        <button
          type="button"
          className="icon-btn"
          aria-label="上个月"
          onClick={() => {
            const next = shiftMonth(year, month0, -1);
            onMonthChange(next.year, next.month0);
          }}
        >
          <IconChevron dir="left" />
        </button>
        <div className="cal-title">{formatMonthTitle(year, month0)}</div>
        <button
          type="button"
          className="icon-btn"
          aria-label="下个月"
          onClick={() => {
            const next = shiftMonth(year, month0, 1);
            onMonthChange(next.year, next.month0);
          }}
        >
          <IconChevron dir="right" />
        </button>
      </div>
      <button
        type="button"
        className="today-btn"
        onClick={() => {
          onMonthChange(todayDate.getFullYear(), todayDate.getMonth());
          onSelect(today);
        }}
      >
        今天
      </button>
      <div className="cal-grid">
        {DOW.map((d) => (
          <div key={d} className="cal-dow">
            {d}
          </div>
        ))}
        {cells.map((key, index) => {
          if (!key) {
            return <div key={`e-${index}`} className="cal-cell is-empty-slot" />;
          }
          const future = isFutureKey(key, today);
          const written = isEntryWritten(entries[key]);
          const isToday = key === today;
          const isSelected = key === selected;
          const day = Number(key.slice(8));
          return (
            <button
              key={key}
              type="button"
              disabled={future}
              className={[
                "cal-cell",
                future ? "is-future" : "",
                isToday ? "is-today" : "",
                isSelected ? "is-selected" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => onSelect(key)}
              aria-label={
                future
                  ? `${day}日，还没到这一天`
                  : `${day}日${written ? "，已有记录" : ""}${isToday ? "，今天" : ""}`
              }
              aria-current={isToday ? "date" : undefined}
              aria-pressed={isSelected}
            >
              <span className="cal-num">{day}</span>
              {written && !future ? <span className="cal-dot" /> : null}
            </button>
          );
        })}
      </div>
    </aside>
  );
}
