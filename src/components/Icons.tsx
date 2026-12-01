import type { ReactNode } from 'react'


type IconProps = { size?: number }

function Svg({ size = 16, children }: IconProps & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}

export function IconSearch(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5 14 14" />
    </Svg>
  )
}

export function IconList(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 4h10M3 8h10M3 12h7" />
    </Svg>
  )
}

export function IconSettings(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 2.5v1.5M8 12v1.5M2.5 8h1.5M12 8h1.5M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M3.8 12.2l1.1-1.1M11.1 4.9l1.1-1.1" />
    </Svg>
  )
}

export function IconCalendar(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.5" y="3.5" width="11" height="10" rx="1.2" />
      <path d="M2.5 6.5h11M5.5 2.5v2M10.5 2.5v2" />
    </Svg>
  )
}

export function IconClose(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </Svg>
  )
}

export function IconChevron(props: IconProps & { dir: 'left' | 'right' }) {
  return (
    <Svg {...props}>
      {props.dir === 'left' ? <path d="M10 3.5 5.5 8 10 12.5" /> : <path d="M6 3.5 10.5 8 6 12.5" />}
    </Svg>
  )
}

export function IconFile(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 2.5h5l3 3V13.5h-8z" />
      <path d="M9.5 2.5V5.5h3" />
    </Svg>
  )
}


export function IconBold(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 3.5h5.2a2.6 2.6 0 0 1 0 5.2H4.5zM4.5 8.7h5.8a2.7 2.7 0 0 1 0 5.3H4.5z" />
    </Svg>
  )
}

export function IconItalic(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M7 3.5h5M4 12.5h5M9.5 3.5 6.5 12.5" />
    </Svg>
  )
}

export function IconH1(props: IconProps) {
  return (
    <svg width={props.size ?? 16} height={props.size ?? 16} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <text x="1" y="12.5" fontSize="9" fontFamily="Georgia, serif" fontWeight="600">H1</text>
    </svg>
  )
}

export function IconH2(props: IconProps) {
  return (
    <svg width={props.size ?? 16} height={props.size ?? 16} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <text x="1" y="12.5" fontSize="9" fontFamily="Georgia, serif" fontWeight="600">H2</text>
    </svg>
  )
}

export function IconBullet(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6.5 4h7M6.5 8h7M6.5 12h7" />
      <circle cx="3.5" cy="4" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="3.5" cy="8" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="3.5" cy="12" r="0.8" fill="currentColor" stroke="none" />
    </Svg>
  )
}

export function IconNumbered(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6.5 4h7M6.5 8h7M6.5 12h7" />
      <path d="M3 3.2v3M3 3.2h1.2M2.4 6.2h2" />
      <path d="M2.5 8.2h1.8c.6 0 .9.4.9.8s-.3.8-.9.8H3l1.4 1.8H2.4" />
    </Svg>
  )
}

export function IconQuote(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.5 12.5 6.5 3.5M9.5 12.5 12.5 3.5" />
    </Svg>
  )
}

export function IconDivider(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.5 8h11" />
    </Svg>
  )
}

export function IconAttach(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9.8 4.8 5.2 9.4a2.4 2.4 0 0 0 3.4 3.4l5-5a3.4 3.4 0 0 0-4.8-4.8l-5.2 5.2" />
    </Svg>
  )
}

export function IconEmoji(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.2" />
      <path d="M5.7 6.4h0.1M10.3 6.4h0.1" strokeWidth="1.8" />
      <path d="M5.6 9.2c.7 1.2 1.8 1.8 3.4 1.8s2.7-.6 3.4-1.8" />
    </Svg>
  )
}

export function IconAlignLeft(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.5 4h11M2.5 8h7.5M2.5 12h11" />
    </Svg>
  )
}

export function IconAlignCenter(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 4h10M5 8h6M3 12h10" />
    </Svg>
  )
}

export function IconAlignRight(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.5 4h11M6 8h7.5M2.5 12h11" />
    </Svg>
  )
}

export function IconTable(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.5" y="3.5" width="11" height="9" rx="0.8" />
      <path d="M2.5 7h11M2.5 10.5h11M6.2 3.5v9M9.8 3.5v9" />
    </Svg>
  )
}

export function IconWeather(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.8 11.4h6.8a2.6 2.6 0 0 0 .5-5.15 3.4 3.4 0 0 0-6.45-1.15 2.55 2.55 0 0 0-.85 6.3Z" />
    </Svg>
  )
}
