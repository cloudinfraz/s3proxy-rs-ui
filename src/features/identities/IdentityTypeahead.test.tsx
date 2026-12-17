// @vitest-environment jsdom
// T016 (#243, 009 US5-5/6/7/8, FR-152, FR-121, FR-180): typeahead of the identity pickers over listIdentityProjectionPage.
// Rendered component, request log of every invokeOperation call. Synthetic data only.
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import IdentityTypeahead from './IdentityTypeahead'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

type Identity = Schema['IdentityProjection']
const identity = (n: number, patch: Partial<Identity> = {}): Identity => ({
  credential_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, s3_access_key: `SMOKE${n}`, azure_account: `acct${n}`,
  access_mode: 'virtual', use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0, ...patch,
})
const api = vi.mocked(invokeOperation) as unknown as { mock: { calls: Array<[string, { parameters?: { query?: Record<string, unknown> }; signal?: AbortSignal }]> }; mockImplementation: (fn: (id: string, input: unknown) => unknown) => void }
const calls = () => api.mock.calls.filter(([id]) => id === 'listIdentityProjectionPage')
const LABEL = 'Search identities by prefix'
const box = () => screen.getByRole('combobox', { name: LABEL }) as HTMLInputElement
const live = () => box().closest('.search-combobox')!.querySelector('[aria-live]')!.textContent
const type = (value: string) => { box().focus(); fireEvent.change(box(), { target: { value } }) }

function Host({ accessMode = 'virtual', refuse, notice }: { accessMode?: 'direct' | 'virtual' | null; refuse?: (i: Identity) => string | null; notice?: string }) {
  const [selected, setSelected] = useState('')
  return <><p data-testid="selected">{selected}</p><IdentityTypeahead accessMode={accessMode} selectedId={selected} refuse={refuse} onChoose={i => { setSelected(i.credential_id!); return notice }} /><button onClick={() => setSelected('other')}>pick elsewhere</button></>
}
function backend(items: Identity[] = [identity(1), identity(2)], more = false) {
  api.mockImplementation((id: string) => id === 'listIdentityProjectionPage' ? Promise.resolve({ items, next_after_id: more ? 'cursor' : null, default_page_size: 100, max_page_size: 200 }) : Promise.reject(new Error(`unexpected ${id}`)))
}
beforeEach(() => { vi.mocked(invokeOperation).mockReset() })
afterEach(() => { cleanup() })

describe('IdentityTypeahead', () => {
  it('US5-6: an empty field and an invalid term send nothing', async () => {
    backend(); render(<Host />)
    type('SM'); type('')
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(calls()).toEqual([])
    type('bad key'); await new Promise(resolve => setTimeout(resolve, 400))
    expect(calls()).toEqual([])
    await waitFor(() => expect(live()).toMatch(/Search failed\. .*1 to 20 letters or digits/))
  })

  it('US5-5: one request with the prefix, the access mode and limit 100, after 300 ms; the match is chosen by keyboard and the hint follows the selection', async () => {
    backend(); render(<Host />)
    type('SMOKE'); expect(calls()).toEqual([])
    await waitFor(() => expect(calls()).toHaveLength(1))
    expect(calls()[0][1].parameters?.query).toEqual({ limit: 100, access_mode: 'virtual', s3_access_key_prefix: 'SMOKE' })
    await waitFor(() => expect(live()).toBe('2 identities match.'))
    expect(box().getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(screen.getByTestId('selected').textContent).toBe(identity(1).credential_id)
    expect(box().value).toBe(''); expect(document.activeElement).toBe(box())
    expect(live()).toBe('Identity "SMOKE1" selected.')
    fireEvent.click(screen.getByRole('button', { name: 'pick elsewhere' }))
    expect(live()).toBe('')
    expect(calls()).toHaveLength(1)
  })

  it('sends no access_mode when the consumer has none, and the Azure account prefix when that field is chosen', async () => {
    backend(); render(<Host accessMode={null} />)
    fireEvent.change(screen.getByLabelText('Search by'), { target: { value: 'azure_account' } })
    type('Acct'); await waitFor(() => expect(calls()).toHaveLength(1))
    expect(calls()[0][1].parameters?.query).toEqual({ limit: 100, azure_account_prefix: 'Acct' })
    expect(Object.keys(calls()[0][1].parameters!.query!)).not.toContain('s3_access_key_prefix')
  })

  it('more matches than the limit are announced, no further page is requested', async () => {
    backend(Array.from({ length: 100 }, (_, i) => identity(i + 1)), true); render(<Host />)
    type('SMOKE'); await screen.findByRole('listbox')
    await waitFor(() => expect(live()).toContain('More than 100 identities have access keys that start with "SMOKE". Type more characters.'))
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(calls()).toHaveLength(1)
    expect(calls()[0][1].parameters?.query).not.toHaveProperty('after_id')
  })

  it('US5-7: a 400 is shown, never replaced by an unfiltered list, and clearing recovers', async () => {
    api.mockImplementation(() => Promise.reject(new ApiError(400, 'The request is invalid. Review the entered values and try again.')))
    render(<Host />)
    type('SMOKE'); await waitFor(() => expect(live()).toContain('Search failed. The request is invalid.'))
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(calls()).toHaveLength(1)
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(live()).toBe(''); expect(box().value).toBe('')
  })

  it('a new term aborts the earlier request; a refusal chooses nothing', async () => {
    const seen: AbortSignal[] = []
    api.mockImplementation((_id: string, input: unknown) => { seen.push((input as { signal: AbortSignal }).signal); return new Promise(() => {}) })
    render(<Host />)
    type('SM'); await act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }) })
    type('SMO'); await act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }) })
    expect(seen[0].aborted).toBe(true); expect(seen[1].aborted).toBe(false)
    cleanup()
    backend([identity(1, { enabled: false })])
    render(<Host refuse={i => i.enabled ? null : `Identity "${i.s3_access_key}" is disabled.`} />)
    type('SMOKE'); await screen.findByRole('listbox')
    fireEvent.keyDown(box(), { key: 'ArrowDown' }); fireEvent.keyDown(box(), { key: 'Enter' })
    expect(screen.getByTestId('selected').textContent).toBe('')
    expect(live()).toBe('Identity "SMOKE1" is disabled.')
  })

  it('the consumer notice replaces the selection hint and a click on an option chooses it', async () => {
    backend(); render(<Host notice='Identity "SMOKE2" added as a principal.' />)
    type('SMOKE'); const list = await screen.findByRole('listbox')
    fireEvent.click(within(list).getByRole('option', { name: 'SMOKE2' }))
    expect(live()).toBe('Identity "SMOKE2" added as a principal.')
    type('S'); expect(live()).toBe('')
  })
})
