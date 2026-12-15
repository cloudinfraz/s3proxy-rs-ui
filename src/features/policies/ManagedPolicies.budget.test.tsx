// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { responseBudgetBytes } from '../../api/client'
import ManagedPolicies from './ManagedPolicies'

const uuid = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
const secretLooking = 'SENTINEL-DESCRIPTION-CONTENT'

// A real listAdminPolicies page of `count` items whose serialized size is exactly `bytes`.
function page(count: number, bytes: number) {
  const make = (description: string) => JSON.stringify({
    items: Array.from({ length: count }, (_, index) => ({
      id: uuid(index), name: `policy-${index}`, description, revision: 1, built_in: false, deletable: true,
      credential_attachment_count: 0, role_attachment_count: 0, updated_at: '2026-01-01T00:00:00Z',
    })),
    next_after_id: null, default_page_size: 100, max_page_size: 200,
  })
  const base = make('').length
  const extra = bytes - base
  const each = Math.floor(extra / count)
  const body = make(`${secretLooking}${'a'.repeat(Math.max(0, each - secretLooking.length))}`)
  return body + ' '.repeat(bytes - body.length) // trailing JSON whitespace pads to the exact size
}

function render_() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><ManagedPolicies /></QueryClientProvider>)
}

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const respond = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })

describe('managed policy page budget', () => {
  it('renders a requested 100-item page at the exact budget (about 20 KiB per item)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond(page(100, responseBudgetBytes.object))))
    render_()
    expect(await screen.findByText('policy-0')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('renders a maximum 200-item page at the exact budget (about 10 KiB per item)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond(page(200, responseBudgetBytes.object))))
    render_()
    expect(await screen.findByText('policy-0')).toBeTruthy()
  })

  it('shows only the sanitized invalid-response error with retry when the page is one byte over', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(page(100, responseBudgetBytes.object + 1)))
    vi.stubGlobal('fetch', fetchMock)
    render_()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('The control service returned an invalid response.')
    expect(alert.textContent).not.toContain(secretLooking)
    expect(document.body.textContent).not.toContain(secretLooking)
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy()
    expect(screen.queryByText('policy-0')).toBeNull()
  })

  it('shows the invalid-response error when a policy name violates the contract name rule', async () => {
    const body = {
      items: [{
        id: uuid(0), name: 'bad name', description: '', revision: 1, built_in: false, deletable: true,
        credential_attachment_count: 0, role_attachment_count: 0, updated_at: '2026-01-01T00:00:00Z',
      }],
      next_after_id: null, default_page_size: 100, max_page_size: 200,
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond(JSON.stringify(body))))
    render_()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('The control service returned an invalid response.')
    expect(screen.queryByText('bad name')).toBeNull()
  })
})
