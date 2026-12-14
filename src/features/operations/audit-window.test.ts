import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  auditPageSizes, defaultAuditPageSize, describeWindow, parseAuditPageSize, parseCustomWindow, parseUtcInput,
  parseWindowFromUrl, resolvePreset, windowToUrl,
} from './audit-window'

const now = new Date('2026-09-07T10:30:45.678Z')
const originalTz = process.env.TZ

// Every case runs under a UTC and two non-UTC zones: nothing may depend on the local zone.
describe.each(['UTC', 'America/Los_Angeles', 'Asia/Kolkata'])('audit window (TZ=%s)', zone => {
  beforeEach(() => { process.env.TZ = zone })
  afterEach(() => { if (originalTz === undefined) delete process.env.TZ; else process.env.TZ = originalTz })

  describe('resolvePreset', () => {
    it('resolves All time to no bounds', () => expect(resolvePreset('all', now)).toEqual({}))
    it.each([
      ['last-hour', '2026-09-07T09:30:45Z'],
      ['last-24-hours', '2026-09-06T10:30:45Z'],
      ['last-7-days', '2026-08-31T10:30:45Z'],
    ] as const)('resolves %s to an absolute UTC instant from the injected now (whole seconds)', (preset, from) => {
      expect(resolvePreset(preset, now)).toEqual({ from })
    })
    it('never reads the clock: the same now gives the same window', () => {
      expect(resolvePreset('last-hour', now)).toEqual(resolvePreset('last-hour', new Date(now)))
    })
  })

  describe('parseUtcInput', () => {
    it('reads YYYY-MM-DD HH:MM as UTC regardless of the local zone', () => {
      expect(parseUtcInput('2026-09-07 10:00')).toEqual({ ok: true, value: '2026-09-07T10:00:00Z' })
      expect(parseUtcInput('  2026-12-31 23:59  ')).toEqual({ ok: true, value: '2026-12-31T23:59:00Z' })
    })
    it('accepts optional seconds and up to six fraction digits (a link value shown back in the field)', () => {
      expect(parseUtcInput('2026-09-07 10:00:30')).toEqual({ ok: true, value: '2026-09-07T10:00:30Z' })
      expect(parseUtcInput('2026-09-07 10:00:30.120000')).toEqual({ ok: true, value: '2026-09-07T10:00:30.12Z' })
    })
    it.each([
      '', ' ', '2026-09-07', '2026-09-07T10:00', '2026-09-07 10', '2026-9-7 10:00', '2026-09-07 24:00', '2026-09-07 10:60',
      '2026-02-30 10:00', '2026-13-01 10:00', '07/09/2026 10:00', '2026-09-07 10:00Z', '2026-09-07 10:00 +02:00', '2026-09-07 10:00:30.1234567', 'tomorrow',
    ])('rejects %j', text => expect(parseUtcInput(text)).toEqual({ ok: false }))
    it('accepts a leap day only in a leap year', () => {
      expect(parseUtcInput('2028-02-29 00:00').ok).toBe(true)
      expect(parseUtcInput('2027-02-29 00:00').ok).toBe(false)
    })
  })

  describe('parseCustomWindow', () => {
    it('returns the absolute window for valid bounds', () => {
      expect(parseCustomWindow({ from: '2026-09-07 10:00', before: '2026-09-08 10:00' })).toEqual({ ok: true, window: { from: '2026-09-07T10:00:00Z', before: '2026-09-08T10:00:00Z' } })
      expect(parseCustomWindow({ from: '2026-09-07 10:00', before: '' })).toEqual({ ok: true, window: { from: '2026-09-07T10:00:00Z' } })
      expect(parseCustomWindow({ from: '', before: '2026-09-08 10:00' })).toEqual({ ok: true, window: { before: '2026-09-08T10:00:00Z' } })
    })
    it('reports each unparsable bound separately', () => {
      expect(parseCustomWindow({ from: 'x', before: '2026-09-08 10:00' })).toEqual({ ok: false, errors: ['from-invalid'] })
      expect(parseCustomWindow({ from: '2026-09-08 10:00', before: 'y' })).toEqual({ ok: false, errors: ['before-invalid'] })
      expect(parseCustomWindow({ from: 'x', before: 'y' })).toEqual({ ok: false, errors: ['from-invalid', 'before-invalid'] })
    })
    it('rejects from equal to or after before as "order"', () => {
      expect(parseCustomWindow({ from: '2026-09-07 10:00', before: '2026-09-07 10:00' })).toEqual({ ok: false, errors: ['order'] })
      expect(parseCustomWindow({ from: '2026-09-08 10:00', before: '2026-09-07 10:00' })).toEqual({ ok: false, errors: ['order'] })
    })
    it('accepts a window one minute wide', () => {
      expect(parseCustomWindow({ from: '2026-09-07 10:00', before: '2026-09-07 10:01' }).ok).toBe(true)
    })
  })

  describe('parseWindowFromUrl', () => {
    const parse = (query: string) => parseWindowFromUrl(new URLSearchParams(query))
    it('treats a bare address as all time with the default page size', () => {
      expect(parse('')).toEqual({ ok: true, window: {}, size: 50 })
    })
    it('reads a valid absolute window and page size', () => {
      expect(parse('from=2026-09-07T10:00:00Z&before=2026-09-08T10:00:00Z&size=25')).toEqual({
        ok: true, window: { from: '2026-09-07T10:00:00Z', before: '2026-09-08T10:00:00Z' }, size: 25,
      })
    })
    it('normalizes an offset to Z and keeps at most microseconds', () => {
      expect(parse('from=2026-09-07T12:00:00%2B02:00')).toMatchObject({ ok: true, window: { from: '2026-09-07T10:00:00Z' } })
      expect(parse('from=2026-09-07T05:30:00-05:00')).toMatchObject({ ok: true, window: { from: '2026-09-07T10:30:00Z' } })
      expect(parse('from=2026-09-07T10:00:00.123456Z')).toMatchObject({ ok: true, window: { from: '2026-09-07T10:00:00.123456Z' } })
      expect(parse('from=2026-09-07T10:00:00.120Z')).toMatchObject({ ok: true, window: { from: '2026-09-07T10:00:00.12Z' } })
      expect(parse('from=2026-09-07T23:30:00-05:00')).toMatchObject({ ok: true, window: { from: '2026-09-08T04:30:00Z' } })
    })
    it.each([
      'from=2026-09-07T10:00:00.1234567Z', 'from=yesterday', 'from=2026-09-07', 'from=2026-09-07T10:00:00', 'from=2026-02-30T10:00:00Z',
      'before=2026-09-07T25:00:00Z', 'from=2026-09-07T10:00:60Z', 'from=2026-09-07T10:00:00%2B24:00', 'from=', 'before=', 'from=0000-01-01T00:00:00%2B01:00',
    ])('marks %s as link-invalid (no partial window)', query => {
      expect(parse(query)).toMatchObject({ ok: false, error: 'link-invalid' })
    })
    it('marks a reversed or empty window as link-invalid', () => {
      expect(parse('from=2026-09-08T10:00:00Z&before=2026-09-07T10:00:00Z')).toMatchObject({ ok: false, error: 'link-invalid' })
      expect(parse('from=2026-09-07T10:00:00Z&before=2026-09-07T10:00:00Z')).toMatchObject({ ok: false, error: 'link-invalid' })
      expect(parse('from=2026-09-07T10:00:00.000001Z&before=2026-09-07T10:00:00.000002Z')).toMatchObject({ ok: true })
    })
    it('marks a repeated from or before as link-invalid (ambiguous)', () => {
      expect(parse('from=2026-09-07T10:00:00Z&from=2026-09-06T10:00:00Z')).toMatchObject({ ok: false, error: 'link-invalid' })
    })
    it.each(['size=500', 'size=0', 'size=-25', 'size=abc', 'size=', 'size=25.5', 'size=050', 'size=1e2', 'size=25&size=100'])('falls back to the default page size for %s', query => {
      expect(parse(query)).toEqual({ ok: true, window: {}, size: 50 })
    })
    it('keeps the page size when the window is invalid, so the control stays consistent', () => {
      expect(parse('from=nope&size=100')).toEqual({ ok: false, error: 'link-invalid', size: 100 })
    })
    it('ignores unknown parameters, including a cursor', () => {
      expect(parse('cursor=abc&foo=bar&size=100&from=2026-09-07T10:00:00Z')).toEqual({ ok: true, window: { from: '2026-09-07T10:00:00Z' }, size: 100 })
    })
  })

  describe('windowToUrl', () => {
    it('writes only from, before and a non-default size, never a cursor', () => {
      expect(windowToUrl({}, 50).toString()).toBe('')
      expect(windowToUrl({ from: '2026-09-07T10:00:00Z' }, 100).toString()).toBe('from=2026-09-07T10%3A00%3A00Z&size=100')
      expect([...windowToUrl({ from: '2026-09-07T10:00:00Z', before: '2026-09-08T10:00:00Z' }, 25).keys()]).toEqual(['from', 'before', 'size'])
    })
    it.each([
      [{}, 50], [{ from: '2026-09-07T10:00:00Z' }, 25], [{ before: '2026-09-08T10:00:00.5Z' }, 100],
      [{ from: '2026-09-07T10:00:00.123456Z', before: '2026-09-07T10:00:00.123457Z' }, 50],
    ])('round trips %j size %i', (window, size) => {
      expect(parseWindowFromUrl(windowToUrl(window, size))).toEqual({ ok: true, window, size })
    })
  })

  describe('describeWindow', () => {
    it('describes all time, one-sided and two-sided windows in words with UTC', () => {
      expect(describeWindow({})).toBe('Showing all events.')
      expect(describeWindow({ from: '2026-09-07T10:00:00Z' })).toBe('Showing events from 2026-09-07 10:00 UTC (inclusive).')
      expect(describeWindow({ before: '2026-09-08T10:00:00Z' })).toBe('Showing events before 2026-09-08 10:00 UTC (exclusive).')
      expect(describeWindow({ from: '2026-09-07T10:00:00Z', before: '2026-09-08T10:00:00Z' })).toBe('Showing events from 2026-09-07 10:00 UTC (inclusive) until 2026-09-08 10:00 UTC (exclusive).')
    })
    it('shows seconds and fractions only when present, so the description is exact', () => {
      expect(describeWindow({ from: '2026-09-07T10:00:30Z' })).toContain('2026-09-07 10:00:30 UTC')
      expect(describeWindow({ from: '2026-09-07T10:00:30.5Z' })).toContain('2026-09-07 10:00:30.5 UTC')
    })
  })
})

describe('parseAuditPageSize', () => {
  it('offers 25, 50 and 100 with 50 as default', () => {
    expect(auditPageSizes).toEqual([25, 50, 100])
    expect(defaultAuditPageSize).toBe(50)
  })
  it.each([[25, 25], [50, 50], [100, 100], ['25', 25], ['100', 100], [undefined, 50], [null, 50], ['500', 50], [500, 50], ['', 50], ['x', 50]])('parses %j as %i', (value, size) => {
    expect(parseAuditPageSize(value)).toBe(size)
  })
})
