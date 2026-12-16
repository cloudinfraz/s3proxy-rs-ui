// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import { ExactFinder, type ExactFinderControl } from './exact-finder'

type Lookup = (value: string, signal: AbortSignal) => Promise<string>
function deferred<Value>() {
  let resolve!: (value: Value) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise })
  return { promise, resolve, reject }
}

function renderFinder(lookup: Lookup, onFound = vi.fn((item: string) => `Found ${item}.`)) {
  const view = render(<ExactFinder label="Find thing by exact name" pattern="[a-z]{1,8}" maxLength={8} rule="Exact name: 1 to 8 lowercase letters." invalidText="Not looked up. 1 to 8 lowercase letters." notFoundText={value => `No thing is named "${value}". The match is exact.`} validate={value => /^[a-z]{1,8}$/.test(value)} lookup={lookup} onFound={onFound} />)
  const input = screen.getByLabelText('Find thing by exact name') as HTMLInputElement
  const status = input.closest('.exact-finder')!.querySelector('[aria-live]') as HTMLElement
  return { view, input, status, onFound }
}
function type(input: HTMLInputElement, value: string) { fireEvent.change(input, { target: { value } }) }
function enter(input: HTMLInputElement) { fireEvent.submit(input.closest('form')!) }

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('ExactFinder', () => {
  it('is labelled, describes its rule and status, and keeps one empty polite status region before any lookup', () => {
    const { input, status } = renderFinder(vi.fn())
    expect(input.getAttribute('pattern')).toBe('[a-z]{1,8}')
    expect(input.maxLength).toBe(8)
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.getAttribute('aria-atomic')).toBe('true')
    expect(status.getAttribute('role')).toBeNull()
    expect(status.textContent).toBe('')
    const described = input.getAttribute('aria-describedby')!.split(' ')
    expect(described.map(id => document.getElementById(id))).toEqual([screen.getByText('Exact name: 1 to 8 lowercase letters.'), status])
    expect(screen.getByRole('button', { name: 'Find' }).getAttribute('type')).toBe('submit')
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1)
  })

  it('submits with Enter and with the button, one lookup per submit, and announces the consumer text', async () => {
    const lookup = vi.fn<Lookup>(async value => value.toUpperCase())
    const { input, status, onFound } = renderFinder(lookup)
    type(input, 'alpha')
    enter(input)
    await waitFor(() => expect(status.textContent).toBe('Found ALPHA.'))
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(onFound).toHaveBeenCalledWith('ALPHA', 'alpha')
    fireEvent.click(screen.getByRole('button', { name: 'Find' }))
    await waitFor(() => expect(lookup).toHaveBeenCalledTimes(2))
  })

  it('sends nothing for a value that fails the rule and marks the field', () => {
    const lookup = vi.fn<Lookup>()
    const { input, status } = renderFinder(lookup)
    for (const value of ['', 'UPPER', 'has space', 'toolongvalue']) {
      type(input, value)
      enter(input)
      expect(status.textContent).toBe('Not looked up. 1 to 8 lowercase letters.')
      expect(input.getAttribute('aria-invalid')).toBe('true')
    }
    expect(lookup).not.toHaveBeenCalled()
  })

  it('reports HTTP 404 as not found and HTTP 400 as an invalid value, without an alert', async () => {
    const lookup = vi.fn<Lookup>().mockRejectedValueOnce(new ApiError(404, 'gone')).mockRejectedValueOnce(new ApiError(400, 'bad'))
    const { input, status } = renderFinder(lookup)
    type(input, 'missing')
    enter(input)
    await waitFor(() => expect(status.textContent).toBe('No thing is named "missing". The match is exact.'))
    expect(input.getAttribute('aria-invalid')).toBeNull()
    enter(input)
    await waitFor(() => expect(status.textContent).toBe('Not looked up. 1 to 8 lowercase letters.'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['403', new ApiError(403, 'The request was denied. Your session will be verified.')],
    ['500', new ApiError(500, 'The control service could not complete the request.')],
    ['network', new ApiError(0, 'The control service could not be reached.', null, 'transport')],
    ['invalid response', new ApiError(502, 'The control service returned an invalid response.', null, 'invalid-response')],
  ])('shows a %s failure as an error of this finder only and retries the same value', async (_, failure) => {
    const lookup = vi.fn<Lookup>().mockRejectedValueOnce(failure).mockResolvedValueOnce('ALPHA')
    const { input, status } = renderFinder(lookup)
    type(input, 'alpha')
    enter(input)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(failure.message)
    expect(input.closest('.exact-finder')!.contains(alert)).toBe(true)
    expect(status.textContent).toBe('')
    fireEvent.click(screen.getByRole('button', { name: /Retry lookup/ }))
    await waitFor(() => expect(status.textContent).toBe('Found ALPHA.'))
    expect(lookup.mock.calls.map(([value]) => value)).toEqual(['alpha', 'alpha'])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('aborts the earlier lookup on a new submit and renders only the later result', async () => {
    const first = deferred<string>()
    const second = deferred<string>()
    const signals: AbortSignal[] = []
    const lookup = vi.fn<Lookup>((_, signal) => { signals.push(signal); return signals.length === 1 ? first.promise : second.promise })
    const { input, status, onFound } = renderFinder(lookup)
    type(input, 'first')
    enter(input)
    expect(status.textContent).toBe('Looking up "first"...')
    type(input, 'second')
    enter(input)
    expect(signals[0].aborted).toBe(true)
    expect(signals[1].aborted).toBe(false)
    second.resolve('SECOND')
    await waitFor(() => expect(status.textContent).toBe('Found SECOND.'))
    first.resolve('FIRST')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(status.textContent).toBe('Found SECOND.')
    expect(onFound).toHaveBeenCalledTimes(1)
  })

  it('drops an aborted earlier failure', async () => {
    const first = deferred<string>()
    const lookup = vi.fn<Lookup>().mockImplementationOnce(() => first.promise).mockResolvedValueOnce('SECOND')
    const { input, status } = renderFinder(lookup)
    type(input, 'first')
    enter(input)
    type(input, 'second')
    enter(input)
    await waitFor(() => expect(status.textContent).toBe('Found SECOND.'))
    first.reject(new ApiError(500, 'late failure'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(status.textContent).toBe('Found SECOND.')
  })

  it('aborts the lookup and drops its result when the finder leaves the page', async () => {
    const first = deferred<string>()
    let signal: AbortSignal | undefined
    const lookup = vi.fn<Lookup>((_, received) => { signal = received; return first.promise })
    const { view, input, onFound } = renderFinder(lookup)
    type(input, 'alpha')
    enter(input)
    view.unmount()
    expect(signal?.aborted).toBe(true)
    first.resolve('ALPHA')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(onFound).not.toHaveBeenCalled()
  })

  it('cancel() aborts the in-flight lookup, clears the pending status and drops the late result', async () => {
    const first = deferred<string>()
    let signal: AbortSignal | undefined
    const control: { current: ExactFinderControl | null } = { current: null }
    const onFound = vi.fn((item: string) => `Found ${item}.`)
    render(<ExactFinder controlRef={control} label="Find thing by exact name" pattern="[a-z]{1,8}" maxLength={8} rule="Exact name: 1 to 8 lowercase letters." invalidText="Not looked up." notFoundText={value => `No thing is named "${value}".`} validate={value => /^[a-z]{1,8}$/.test(value)} lookup={(_, received) => { signal = received; return first.promise }} onFound={onFound} />)
    const input = screen.getByLabelText('Find thing by exact name') as HTMLInputElement
    const status = input.closest('.exact-finder')!.querySelector('[aria-live]') as HTMLElement
    type(input, 'alpha')
    enter(input)
    expect(status.textContent).toBe('Looking up "alpha"...')
    act(() => control.current!.cancel())
    expect(signal?.aborted).toBe(true)
    expect(status.textContent).toBe('')
    first.resolve('ALPHA')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(onFound).not.toHaveBeenCalled()
    expect(input.value).toBe('alpha')
  })

  it('does not move focus on its own', async () => {
    const { input, status } = renderFinder(vi.fn<Lookup>().mockRejectedValue(new ApiError(404, 'gone')))
    input.focus()
    type(input, 'missing')
    enter(input)
    await waitFor(() => expect(status.textContent).toContain('No thing is named'))
    expect(document.activeElement).toBe(input)
  })

  it('inside another form it renders no form of its own, and Enter or the Find button looks up without submitting the outer form', async () => {
    const outer = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())
    const lookup = vi.fn(async (value: string) => value)
    render(<form onSubmit={outer}><ExactFinder inForm label="Find thing by exact name" maxLength={8} rule="Rule." invalidText="Invalid." notFoundText={value => value} validate={value => value.length > 0} lookup={lookup} onFound={item => `Found ${item}.`} /></form>)
    const input = screen.getByLabelText('Find thing by exact name') as HTMLInputElement
    expect(document.querySelectorAll('form')).toHaveLength(1)
    expect(input.getAttribute('pattern')).toBeNull()
    expect(screen.getByRole('button', { name: 'Find' }).getAttribute('type')).toBe('button')
    type(input, 'one')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(lookup).toHaveBeenCalledTimes(1))
    type(input, 'two')
    fireEvent.click(screen.getByRole('button', { name: 'Find' }))
    await waitFor(() => expect(lookup).toHaveBeenCalledTimes(2))
    expect(lookup.mock.calls.map(([value]) => value)).toEqual(['one', 'two'])
    expect(outer).not.toHaveBeenCalled()
  })
})
