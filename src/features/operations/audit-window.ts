// Pure model of the audit time window and page size. UTC only: nothing here
// reads the local time zone or the clock (`now` is always injected).

/** Absolute UTC instants as RFC 3339 `Z` strings with at most microseconds. `from` is inclusive, `before` exclusive. */
export interface AuditWindow { from?: string; before?: string }

export const auditPageSizes = [25, 50, 100] as const
export const defaultAuditPageSize = 50
export type AuditWindowPreset = 'all' | 'last-hour' | 'last-24-hours' | 'last-7-days'
export type AuditWindowError = 'from-invalid' | 'before-invalid' | 'order' | 'link-invalid'

interface Instant { ms: number; micro: number }

const rfc3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/
const utcInput = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/

function instantFrom(parts: { y: number; mo: number; d: number; h: number; mi: number; s: number; fraction?: string; offsetMinutes?: number }): Instant | null {
  const { y, mo, d, h, mi, s } = parts
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null
  const date = new Date(0)
  date.setUTCFullYear(y, mo - 1, d)
  date.setUTCHours(h, mi, s, 0)
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null // 30 February and the like
  const ms = date.getTime() - (parts.offsetMinutes ?? 0) * 60_000
  const year = new Date(ms).getUTCFullYear()
  if (year < 1 || year > 9999) return null
  return { ms, micro: parts.fraction ? Number(parts.fraction.padEnd(6, '0')) : 0 }
}

function format({ ms, micro }: Instant): string {
  const base = new Date(ms).toISOString().slice(0, 19)
  const fraction = String(micro).padStart(6, '0').replace(/0+$/, '')
  return `${base}${fraction ? `.${fraction}` : ''}Z`
}

function compare(a: Instant, b: Instant) {
  return a.ms - b.ms || a.micro - b.micro
}

function parseRfc3339(text: string): Instant | null {
  const match = rfc3339.exec(text)
  if (!match) return null
  const offset = match[8]
  let offsetMinutes = 0
  if (offset !== 'Z') {
    const hours = Number(offset.slice(1, 3))
    const minutes = Number(offset.slice(4, 6))
    if (hours > 23 || minutes > 59) return null
    offsetMinutes = (offset[0] === '-' ? -1 : 1) * (hours * 60 + minutes)
  }
  return instantFrom({ y: Number(match[1]), mo: Number(match[2]), d: Number(match[3]), h: Number(match[4]), mi: Number(match[5]), s: Number(match[6]), fraction: match[7], offsetMinutes })
}

export type UtcInputResult = { ok: true; value: string } | { ok: false }

/** `YYYY-MM-DD HH:MM` (optionally `:SS` and up to six fraction digits) read as UTC. */
export function parseUtcInput(text: string): UtcInputResult {
  const match = utcInput.exec(text.trim())
  if (!match) return { ok: false }
  const instant = instantFrom({ y: Number(match[1]), mo: Number(match[2]), d: Number(match[3]), h: Number(match[4]), mi: Number(match[5]), s: Number(match[6] ?? 0), fraction: match[7] })
  return instant ? { ok: true, value: format(instant) } : { ok: false }
}

const presetDurations: Record<Exclude<AuditWindowPreset, 'all'>, number> = {
  'last-hour': 3_600_000,
  'last-24-hours': 86_400_000,
  'last-7-days': 7 * 86_400_000,
}

/** Resolves a preset once, to an absolute `from` (whole seconds, never later than the exact instant). */
export function resolvePreset(preset: AuditWindowPreset, now: Date): AuditWindow {
  if (preset === 'all') return {}
  const ms = Math.floor((now.getTime() - presetDurations[preset]) / 1000) * 1000
  return { from: format({ ms, micro: 0 }) }
}

function orderOk(from: Instant | null, before: Instant | null) {
  return !from || !before || compare(from, before) < 0
}

export type CustomWindowResult = { ok: true; window: AuditWindow } | { ok: false; errors: AuditWindowError[] }

/** Validates the two text fields of a custom range. An empty field means no bound on that side. */
export function parseCustomWindow(input: { from: string; before: string }): CustomWindowResult {
  const errors: AuditWindowError[] = []
  const window: AuditWindow = {}
  const bounds: Array<Instant | null> = [null, null]
  for (const [index, key] of (['from', 'before'] as const).entries()) {
    if (!input[key].trim()) continue
    const result = parseUtcInput(input[key])
    if (!result.ok) { errors.push(key === 'from' ? 'from-invalid' : 'before-invalid'); continue }
    window[key] = result.value
    bounds[index] = parseRfc3339(result.value)
  }
  if (!errors.length && !orderOk(bounds[0], bounds[1])) errors.push('order')
  return errors.length ? { ok: false, errors } : { ok: true, window }
}

export function parseAuditPageSize(value: unknown): number {
  const size = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN
  return (auditPageSizes as readonly number[]).includes(size) && String(size) === String(value) ? size : defaultAuditPageSize
}

export type UrlWindowResult = { ok: true; window: AuditWindow; size: number } | { ok: false; error: 'link-invalid'; size: number }

/**
 * Reads the window and page size from the address. Unknown parameters (and
 * any cursor) are ignored. An invalid or repeated `from`/`before`, or an
 * empty or reversed window, is `link-invalid`; no partial window is used.
 * An unsupported `size` falls back to the default page size.
 */
export function parseWindowFromUrl(params: URLSearchParams): UrlWindowResult {
  const sizes = params.getAll('size')
  const size = sizes.length === 1 ? parseAuditPageSize(sizes[0]) : defaultAuditPageSize
  const window: AuditWindow = {}
  const bounds: Array<Instant | null> = [null, null]
  for (const [index, key] of (['from', 'before'] as const).entries()) {
    const values = params.getAll(key)
    if (!values.length) continue
    const instant = values.length === 1 ? parseRfc3339(values[0]) : null
    if (!instant) return { ok: false, error: 'link-invalid', size }
    window[key] = format(instant)
    bounds[index] = instant
  }
  if (!orderOk(bounds[0], bounds[1])) return { ok: false, error: 'link-invalid', size }
  return { ok: true, window, size }
}

/** The address query for a window and page size. Never contains a cursor; the default size is omitted. */
export function windowToUrl(window: AuditWindow, size: number): URLSearchParams {
  const params = new URLSearchParams()
  if (window.from) params.set('from', window.from)
  if (window.before) params.set('before', window.before)
  if (size !== defaultAuditPageSize) params.set('size', String(size))
  return params
}

/** `2026-09-07T10:00:30.5Z` as `2026-09-07 10:00:30.5`: seconds and fraction only when present. */
export function formatUtcInput(value: string): string {
  return value.replace('T', ' ').replace('Z', '').replace(/^(\S+ \d{2}:\d{2}):00$/, '$1')
}

export function describeWindow(window: AuditWindow): string {
  const from = window.from ? `from ${formatUtcInput(window.from)} UTC (inclusive)` : ''
  const before = window.before ? `${from ? 'until' : 'before'} ${formatUtcInput(window.before)} UTC (exclusive)` : ''
  return from || before ? `Showing events ${[from, before].filter(Boolean).join(' ')}.` : 'Showing all events.'
}
