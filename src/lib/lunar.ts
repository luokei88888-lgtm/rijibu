/**
 * Civil Chinese lunar calendar, 1900–2100.
 * Uses the widely published lunar month table and the same
 * 1900-01-31 = 正月初一 epoch found in common converters.
 * Checked against Hong Kong Observatory-style dates, including
 * 2026-11-30 = 十月廿二 and 2025-11-30 = 十月十一.
 */
const LUNAR_INFO = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0,
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0,
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
  0x0d520,
]

const MONTHS = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊']
const DAYS = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
]

const EPOCH_UTC = Date.UTC(1900, 0, 31)

function info(year: number): number | null {
  const index = year - 1900
  if (index < 0 || index >= LUNAR_INFO.length) return null
  return LUNAR_INFO[index] ?? null
}

function leapMonth(year: number): number {
  const raw = info(year)
  return raw == null ? 0 : raw & 0xf
}

function leapDays(year: number): number {
  if (!leapMonth(year)) return 0
  const raw = info(year)
  if (raw == null) return 0
  return raw & 0x10000 ? 30 : 29
}

function monthDays(year: number, month: number): number {
  const raw = info(year)
  if (raw == null) return 0
  return raw & (0x10000 >> month) ? 30 : 29
}

function yearDays(year: number): number {
  const raw = info(year)
  if (raw == null) return 0
  let total = 348
  for (let bit = 0x8000; bit > 0x8; bit >>= 1) {
    if (raw & bit) total += 1
  }
  return total + leapDays(year)
}

export type LunarDate = {
  year: number
  month: number
  day: number
  leap: boolean
}

export function solarToLunar(year: number, month: number, day: number): LunarDate | null {
  if (info(year) == null) return null
  const offset = Math.round((Date.UTC(year, month - 1, day) - EPOCH_UTC) / 86400000)
  if (offset < 0) return null
  let remain = offset
  let lunarYear = 1900
  for (let y = 1900; y <= 2100; y += 1) {
    const days = yearDays(y)
    if (remain < days) {
      lunarYear = y
      break
    }
    remain -= days
  }
  const leap = leapMonth(lunarYear)
  let isLeap = false
  let monthIndex = 1
  while (monthIndex < 13) {
    let days: number
    if (leap > 0 && monthIndex === leap + 1 && !isLeap) {
      monthIndex -= 1
      isLeap = true
      days = leapDays(lunarYear)
    } else {
      days = monthDays(lunarYear, monthIndex)
    }
    if (isLeap && monthIndex === leap + 1) {
      isLeap = false
    }
    if (remain < days) break
    remain -= days
    monthIndex += 1
  }
  return {
    year: lunarYear,
    month: monthIndex,
    day: remain + 1,
    leap: isLeap,
  }
}

export function formatLunarDate(dateKey: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const lunar = solarToLunar(year, month, day)
  if (!lunar || lunar.month < 1 || lunar.month > 12 || lunar.day < 1 || lunar.day > 30) return null
  const monthName = MONTHS[lunar.month - 1]
  const dayName = DAYS[lunar.day - 1]
  if (!monthName || !dayName) return null
  return `${lunar.leap ? '闰' : ''}${monthName}月${dayName}`
}
