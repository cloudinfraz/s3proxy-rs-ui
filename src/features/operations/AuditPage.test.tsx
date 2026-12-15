// @vitest-environment jsdom

// Characterization of the CURRENT Audit page (legacy `listAuditEvents`, one
// window paged in the browser). Written on the old code and kept unchanged:
// these are the must-not-change items MNC-A2, A3, A4, A7, A8, A10 (FR-043,
// FR-044). Already covered elsewhere: OperationsPages.interactions.test.tsx
// (window change, paging, refresh), e2e shell-operations UI069-05, routing tests.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import AuditPage from './AuditPage'
import { auditEvents } from './AuditPage.fixtures'

const mocks = vi.hoisted(() => ({ api: vi.fn() }))

vi.mock('../../api/client', async importOriginal => ({ ...await importOriginal<typeof import('../../api/client')>() }))
vi.mock('../../api/operations', () => ({ invokeOperation: mocks.api }))

function stubMedia(mobile: boolean) {
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: mobile, media: '(max-width: 560px)', onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(() => true),
  })))
}

function renderAudit() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><AuditPage /></QueryClientProvider>)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const auditCalls = () => mocks.api.mock.calls.filter(([operationId]) => operationId === 'listAuditEvents')
const button = (name: string) => {
  const element = screen.getByRole('button', { name })
  if (!(element instanceof HTMLButtonElement)) throw new Error(`Expected ${name} to be a button`)
  return element
}
const bodyRows = () => screen.queryAllByRole('row').slice(1)

beforeEach(() => stubMedia(false))
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals() })

describe('Audit page (current behavior)', () => {
  it('focuses the "Audit" heading on load', async () => {
    mocks.api.mockResolvedValue(auditEvents(3))
    renderAudit()
    const heading = screen.getByRole('heading', { level: 1, name: 'Audit' })
    expect(document.activeElement).toBe(heading)
    await screen.findByText('event-0')
    expect(document.activeElement).toBe(heading)
  })

  it('shows "Loading..." while the first request is pending, then the rows', async () => {
    const pending = deferred<unknown[]>()
    mocks.api.mockReturnValue(pending.promise)
    renderAudit()
    expect(screen.getByText('Loading...')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(button('Next page').disabled).toBe(true)
    expect(button('Previous page').disabled).toBe(true)
    pending.resolve(auditEvents(2))
    expect(await screen.findByText('event-1')).toBeTruthy()
    expect(screen.queryByText('Loading...')).toBeNull()
  })

  it('requests the default window of 100 with an AbortSignal and no other parameter', async () => {
    mocks.api.mockResolvedValue(auditEvents(3))
    renderAudit()
    await screen.findByText('event-0')
    expect(auditCalls()).toHaveLength(1)
    const [, options] = auditCalls()[0]
    expect(options.parameters).toEqual({ query: { limit: 100 } })
    expect(options.signal).toBeInstanceOf(AbortSignal)
    expect((screen.getByLabelText('Recent events') as HTMLSelectElement).value).toBe('100')
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['Latest 25', 'Latest 50', 'Latest 100', 'Latest 200'])
  })

  it('shows the column headers and values: created_at verbatim, null actor as "-"', async () => {
    mocks.api.mockResolvedValue(auditEvents(3))
    renderAudit()
    await screen.findByText('event-0')
    expect(screen.getAllByRole('columnheader').map(header => header.textContent)).toEqual(['Time', 'Entity', 'Action', 'Actor'])
    const rows = bodyRows()
    expect(rows).toHaveLength(3)
    const events = auditEvents(3)
    expect(within(rows[0]).getAllByRole('cell').map(cell => cell.textContent)).toEqual([events[0].created_at, 'admin_key', 'event-0', 'operator-0'])
    expect(events[0].created_at).toMatch(/\.123456Z$/)
    expect(within(rows[2]).getAllByRole('cell').map(cell => cell.textContent)).toEqual([events[2].created_at, 'admin_key', 'event-2', '-'])
    expect(screen.getByRole('status').textContent).toBe('3 events in this window')
  })

  it('never renders changes or turns entity_id into a link or text', async () => {
    mocks.api.mockResolvedValue(auditEvents(5))
    renderAudit()
    await screen.findByText('event-0')
    expect(document.body.textContent).not.toContain('synthetic-not-for-display')
    expect(document.body.textContent).not.toContain('entity-0')
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })

  it('pages a 200-event window 25 at a time in the browser with "Page n of m", no request per page', async () => {
    mocks.api.mockResolvedValue(auditEvents(200))
    renderAudit()
    await screen.findByText('event-0')
    expect(screen.getByText('Page 1 of 8')).toBeTruthy()
    expect(bodyRows()).toHaveLength(25)
    expect(button('Previous page').disabled).toBe(true)
    for (let page = 2; page <= 8; page += 1) {
      fireEvent.click(button('Next page'))
      expect(await screen.findByText(`Page ${page} of 8`)).toBeTruthy()
      expect(screen.getByText(`event-${(page - 1) * 25}`)).toBeTruthy()
      expect(screen.queryByText(`event-${(page - 1) * 25 - 1}`)).toBeNull()
    }
    expect(button('Next page').disabled).toBe(true)
    expect(bodyRows()).toHaveLength(25)
    fireEvent.click(button('Previous page'))
    expect(await screen.findByText('Page 7 of 8')).toBeTruthy()
    expect(auditCalls()).toHaveLength(1)
  })

  it('shows a partial last page and a single page without enabling Next', async () => {
    mocks.api.mockResolvedValue(auditEvents(26))
    renderAudit()
    await screen.findByText('event-0')
    expect(screen.getByText('Page 1 of 2')).toBeTruthy()
    fireEvent.click(button('Next page'))
    expect(await screen.findByText('event-25')).toBeTruthy()
    expect(bodyRows()).toHaveLength(1)
    expect(button('Next page').disabled).toBe(true)
  })

  it('returns to page 1 and re-requests when the window changes', async () => {
    mocks.api.mockImplementation(async (_id: string, options: { parameters: { query: { limit: number } } }) => auditEvents(options.parameters.query.limit))
    renderAudit()
    await screen.findByText('event-0')
    fireEvent.click(button('Next page'))
    await screen.findByText('Page 2 of 4')
    fireEvent.change(screen.getByLabelText('Recent events'), { target: { value: '50' } })
    expect(await screen.findByText('Page 1 of 2')).toBeTruthy()
    expect(auditCalls().map(([, options]) => options.parameters.query.limit)).toEqual([100, 50])
  })

  it('disables Refresh while fetching and refetches on click', async () => {
    const second = deferred<unknown[]>()
    mocks.api.mockResolvedValueOnce(auditEvents(2)).mockReturnValueOnce(second.promise)
    renderAudit()
    expect(button('Refresh').disabled).toBe(true)
    await screen.findByText('event-0')
    await waitFor(() => expect(button('Refresh').disabled).toBe(false))
    expect(screen.getByRole('status').textContent).toBe('2 events in this window')

    fireEvent.click(button('Refresh'))
    await waitFor(() => expect(button('Refresh').disabled).toBe(true))
    expect(screen.getByRole('status').textContent).toBe('Refreshing')
    expect(screen.getByText('event-0')).toBeTruthy()
    expect(auditCalls()).toHaveLength(2)
    expect(auditCalls()[1][1].parameters).toEqual({ query: { limit: 100 } })
    expect(auditCalls()[1][1].signal).toBeInstanceOf(AbortSignal)

    second.resolve(auditEvents(4, 'fresh'))
    expect(await screen.findByText('fresh-3')).toBeTruthy()
    expect(button('Refresh').disabled).toBe(false)
    expect(screen.getByRole('status').textContent).toBe('4 events in this window')
  })

  it('shows "No records" for an empty log, with one page and Next disabled', async () => {
    mocks.api.mockResolvedValue([])
    renderAudit()
    expect(await screen.findByText('No records')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('0 events in this window')).toBeTruthy()
    expect(screen.getByText('Page 1 of 1')).toBeTruthy()
    expect(button('Next page').disabled).toBe(true)
    expect(button('Previous page').disabled).toBe(true)
  })

  it('shows an alert with Retry and no table when the first request fails, and recovers on Retry', async () => {
    mocks.api.mockRejectedValueOnce(new ApiError(503, 'audit unavailable')).mockResolvedValueOnce(auditEvents(3))
    renderAudit()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('audit unavailable')
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText('No records')).toBeNull()
    expect(screen.queryByText('Loading...')).toBeNull()
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('event-2')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(auditCalls()).toHaveLength(2)
  })

  it('keeps the last rows and the page when a refetch fails, and shows the alert', async () => {
    mocks.api.mockResolvedValueOnce(auditEvents(60)).mockRejectedValueOnce(new Error('refresh failed'))
    renderAudit()
    await screen.findByText('event-0')
    fireEvent.click(button('Next page'))
    await screen.findByText('event-25')
    await waitFor(() => expect(button('Refresh').disabled).toBe(false))
    fireEvent.click(button('Refresh'))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('refresh failed')
    expect(screen.getByText('event-25')).toBeTruthy()
    expect(bodyRows()).toHaveLength(25)
    expect(screen.getByText('Page 2 of 3')).toBeTruthy()
    expect(screen.getByText('60 events in this window')).toBeTruthy()
  })

  it('renders the same events as a labelled list on a narrow screen', async () => {
    stubMedia(true)
    mocks.api.mockResolvedValue(auditEvents(30))
    renderAudit()
    await screen.findByText('event-0')
    expect(screen.queryByRole('table')).toBeNull()
    const records = document.querySelectorAll('.mobile-records > dl')
    expect(records).toHaveLength(25)
    expect(Array.from(records[2].querySelectorAll('dt')).map(term => term.textContent)).toEqual(['Time', 'Entity', 'Action', 'Actor'])
    expect(Array.from(records[2].querySelectorAll('dd')).map(value => value.textContent)).toEqual([auditEvents(30)[2].created_at, 'admin_key', 'event-2', '-'])
    fireEvent.click(button('Next page'))
    expect(await screen.findByText('event-25')).toBeTruthy()
    expect(document.querySelectorAll('.mobile-records > dl')).toHaveLength(5)
  })

  it('names the pager buttons Previous page and Next page', async () => {
    mocks.api.mockResolvedValue(auditEvents(1))
    renderAudit()
    await screen.findByText('event-0')
    expect(button('Previous page').title).toBe('Previous page')
    expect(button('Next page').title).toBe('Next page')
  })
})
