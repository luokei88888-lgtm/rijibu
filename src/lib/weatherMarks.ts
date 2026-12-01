/** Weather marks shown in the date-line picker. Stored as Unicode + handwritten note; picker buttons use Fluent Emoji 3D (MIT). */
export type WeatherMark = {
  label: string
  mark: string
  icon: string
}

export const WEATHER_MARKS: WeatherMark[] = [
  { label: '晴', mark: '☀️', icon: '/fluent-weather/sun_3d.png' },
  { label: '少云', mark: '🌤️', icon: '/fluent-weather/sun_behind_small_cloud_3d.png' },
  { label: '多云', mark: '⛅', icon: '/fluent-weather/sun_behind_cloud_3d.png' },
  { label: '阴', mark: '☁️', icon: '/fluent-weather/cloud_3d.png' },
  { label: '小雨', mark: '🌦️', icon: '/fluent-weather/sun_behind_rain_cloud_3d.png' },
  { label: '大雨', mark: '🌧️', icon: '/fluent-weather/cloud_with_rain_3d.png' },
  { label: '雷雨', mark: '⛈️', icon: '/fluent-weather/cloud_with_lightning_and_rain_3d.png' },
  { label: '雪', mark: '❄️', icon: '/fluent-weather/snowflake_3d.png' },
  { label: '雾', mark: '🌫️', icon: '/fluent-weather/fog_3d.png' },
  { label: '风', mark: '🌬️', icon: '/fluent-weather/wind_face_3d.png' },
]

export type ParsedWeather = { mark: string; note: string }

function variantsOf(mark: string): string[] {
  const plain = mark.replace(/\uFE0F/g, '')
  return plain === mark ? [mark] : [mark, plain]
}

function stripMarkPrefix(text: string, mark: string): string | null {
  for (const variant of variantsOf(mark)) {
    if (text.startsWith(variant)) return text.slice(variant.length)
  }
  return null
}

function findByMarkPrefix(text: string): WeatherMark | undefined {
  return WEATHER_MARKS.find((item) => stripMarkPrefix(text, item.mark) != null)
}

function findByLabelPrefix(text: string): WeatherMark | undefined {
  return [...WEATHER_MARKS]
    .sort((a, b) => b.label.length - a.label.length)
    .find((item) => text.startsWith(item.label))
}

/** Split stored weather text into the selected mark and the handwritten note. */
export function parseWeather(raw: string): ParsedWeather {
  const text = (raw ?? '').trim()
  if (!text) return { mark: '', note: '' }

  const byMark = findByMarkPrefix(text)
  if (byMark) {
    let rest = (stripMarkPrefix(text, byMark.mark) ?? '').trim()
    if (rest.startsWith(byMark.label)) rest = rest.slice(byMark.label.length)
    return { mark: byMark.mark, note: rest.replace(/^[\s，,]+/, '') }
  }

  const byLabel = findByLabelPrefix(text)
  if (byLabel) {
    let rest = text.slice(byLabel.label.length).replace(/^[\s，,]+/, '')
    const afterMark = stripMarkPrefix(rest, byLabel.mark)
    if (afterMark != null) rest = afterMark
    return { mark: byLabel.mark, note: rest.replace(/^[\s，,]+/, '') }
  }

  for (const item of WEATHER_MARKS) {
    for (const variant of variantsOf(item.mark)) {
      const index = text.indexOf(variant)
      if (index < 0) continue
      const before = text.slice(0, index).trim().replace(/[，,]+$/g, '').trim()
      const after = text.slice(index + variant.length).trim().replace(/^[\s，,]+/, '')
      const note = before === item.label ? after : [before, after].filter(Boolean).join('，')
      return { mark: item.mark, note }
    }
  }

  return { mark: '', note: text }
}

export function composeWeather(mark: string, note: string): string {
  const trimmed = note.trim()
  if (mark && trimmed) return `${mark} ${trimmed}`
  return mark || trimmed
}

export function weatherLabelFor(mark: string): string {
  return WEATHER_MARKS.find((item) => item.mark === mark)?.label ?? ''
}

export function weatherIconFor(mark: string): string | null {
  return WEATHER_MARKS.find((item) => item.mark === mark)?.icon ?? null
}

/** Text used for search and export: Chinese label + handwritten note, no mixed typography. */
export function weatherSearchText(raw: string): string {
  const { mark, note } = parseWeather(raw)
  return [weatherLabelFor(mark), mark, note].filter(Boolean).join(' ')
}

export function weatherPlainText(raw: string): string {
  const { mark, note } = parseWeather(raw)
  const label = weatherLabelFor(mark)
  if (label && note) return `${label}，${note}`
  return label || note
}
