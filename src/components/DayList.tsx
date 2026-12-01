
import { formatLongDate } from '../lib/dates'
import { countChars, openingLine } from '../lib/text'
import { isEntryWritten, type Entry } from '../lib/types'
import { IconClose } from './Icons'

type Props = {
  entries: Record<string, Entry>
  onJump: (date: string) => void
  onClose: () => void
}

export function DayList({ entries, onJump, onClose }: Props) {
  const items = Object.values(entries)
    .filter(isEntryWritten)
    .sort((a, b) => (a.date < b.date ? 1 : -1))

  return (
    <aside className="side-panel" aria-label="篇目">
      <div className="panel-head">
        <h2>篇目</h2>
        <button type="button" className="icon-btn" aria-label="关闭篇目" onClick={onClose}>
          <IconClose />
        </button>
      </div>
      <div className="panel-body">
        {items.length === 0 ? (
          <p className="empty-hint">还没有写过日记。有想记的事，就写下来。</p>
        ) : (
          <ul className="day-list">
            {items.map((entry) => (
              <li key={entry.date}>
                <button type="button" className="day-item" onClick={() => onJump(entry.date)}>
                  <div className="day-date">{formatLongDate(entry.date)}</div>
                  <span className="day-title">{openingLine(entry.html, 40)}</span>
                  <div className="day-meta">{countChars(entry.html)} 字</div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
}
