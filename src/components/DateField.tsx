import { useEffect, useState } from "react";
import { todayKey } from "../lib/dates";

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  max?: string;
};

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function split(value: string): { y: string; m: string; d: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return { y: "", m: "", d: "" };
  return { y: value.slice(0, 4), m: value.slice(5, 7), d: value.slice(8, 10) };
}

function compose(y: string, m: string, d: string, max: string): string {
  if (!y || !m || !d) return "";
  const year = Number(y);
  const month = Number(m);
  const maxDay = daysInMonth(year, month);
  const day = Math.min(Number(d), maxDay);
  const key = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return key > max ? max : key;
}

export function DateField({ label, value, onChange, max = todayKey() }: Props) {
  const [parts, setParts] = useState(() => split(value));

  useEffect(() => {
    setParts(split(value));
  }, [value]);

  const maxYear = Number(max.slice(0, 4));
  const years: number[] = [];
  for (let y = maxYear; y >= 1990; y -= 1) years.push(y);

  const monthMax = parts.y && parts.y === max.slice(0, 4) ? Number(max.slice(5, 7)) : 12;
  const year = parts.y ? Number(parts.y) : 0;
  const month = parts.m ? Number(parts.m) : 0;
  const dim = year && month ? daysInMonth(year, month) : 31;
  const dayMax =
    parts.y && parts.m && `${parts.y}-${parts.m}` === max.slice(0, 7)
      ? Math.min(dim, Number(max.slice(8, 10)))
      : dim;

  function commit(next: { y: string; m: string; d: string }) {
    setParts(next);
    if (!next.y && !next.m && !next.d) {
      onChange("");
      return;
    }
    const composed = compose(next.y, next.m, next.d, max);
    if (composed) onChange(composed);
  }

  return (
    <label className="date-field-label">
      {label}
      <div className="date-field">
        <select
          aria-label={`${label}，年`}
          value={parts.y}
          onChange={(e) => commit({ ...parts, y: e.target.value })}
        >
          <option value="">年</option>
          {years.map((y) => (
            <option key={y} value={String(y)}>
              {y}年
            </option>
          ))}
        </select>
        <select
          aria-label={`${label}，月`}
          value={parts.m}
          onChange={(e) => commit({ ...parts, m: e.target.value })}
        >
          <option value="">月</option>
          {Array.from({ length: monthMax }, (_, i) => i + 1).map((m) => (
            <option key={m} value={String(m).padStart(2, "0")}>
              {m}月
            </option>
          ))}
        </select>
        <select
          aria-label={`${label}，日`}
          value={parts.d}
          onChange={(e) => commit({ ...parts, d: e.target.value })}
        >
          <option value="">日</option>
          {Array.from({ length: dayMax }, (_, i) => i + 1).map((d) => (
            <option key={d} value={String(d).padStart(2, "0")}>
              {d}日
            </option>
          ))}
        </select>
        {value || parts.y || parts.m || parts.d ? (
          <button type="button" className="date-clear" onClick={() => commit({ y: "", m: "", d: "" })}>
            清除
          </button>
        ) : null}
      </div>
    </label>
  );
}
