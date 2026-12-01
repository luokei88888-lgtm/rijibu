const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

export function toDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function todayKey(): string {
  return toDateKey(new Date())
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function formatLongDate(key: string): string {
  const date = parseDateKey(key)
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS[date.getDay()]}`
}

export function formatMonthDay(key: string): string {
  const date = parseDateKey(key)
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

export function formatMonthTitle(year: number, month0: number): string {
  return `${year}年${month0 + 1}月`
}

export function formatClock(iso: string): string {
  const date = new Date(iso)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export function isFutureKey(key: string, today: string = todayKey()): boolean {
  return key > today
}

export function monthCells(year: number, month0: number): (string | null)[] {
  const first = new Date(year, month0, 1)
  let pad = first.getDay() === 0 ? 6 : first.getDay() - 1
  const days = new Date(year, month0 + 1, 0).getDate()
  const cells: (string | null)[] = Array.from({ length: pad }, () => null)
  for (let d = 1; d <= days; d += 1) {
    cells.push(toDateKey(new Date(year, month0, d)))
  }
  while (cells.length % 7 !== 0) cells.push(null)
  return cells
}

export function shiftMonth(year: number, month0: number, delta: number): { year: number; month0: number } {
  const date = new Date(year, month0 + delta, 1)
  return { year: date.getFullYear(), month0: date.getMonth() }
}

export function lastYearKey(key: string): string | null {
  const date = parseDateKey(key)
  const prev = new Date(date.getFullYear() - 1, date.getMonth(), date.getDate())
  if (prev.getMonth() !== date.getMonth() || prev.getDate() !== date.getDate()) return null
  return toDateKey(prev)
}

export function formatBackupTime(iso: string, today: string = todayKey()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '上次备份时间不清'
  const key = toDateKey(date)
  const clock = formatClock(iso)
  if (key === today) return `上次备份是今天 ${clock}`
  const yest = toDateKey(new Date(parseDateKey(today).getTime() - 86400000))
  if (key === yest) return `上次备份是昨天 ${clock}`
  const sameYear = parseDateKey(key).getFullYear() === parseDateKey(today).getFullYear()
  if (sameYear) return `上次备份是 ${formatMonthDay(key)} ${clock}`
  const d = parseDateKey(key)
  return `上次备份是 ${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${clock}`
}

export function isBackupDue(lastBackupAt: string | null, interval: '1' | '3' | '7', now: Date = new Date()): boolean {
  if (!lastBackupAt) return true
  const last = new Date(lastBackupAt)
  if (Number.isNaN(last.getTime())) return true
  const days = Number(interval)
  const due = last.getTime() + days * 86400000
  return now.getTime() >= due
}
