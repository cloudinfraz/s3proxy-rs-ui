// @vitest-environment jsdom

import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useOneTimeCredential } from './use-one-time-credential'

type Material = { accessKey: string; secretKey: string }
const material: Material = { accessKey: 'AK', secretKey: 'super-secret' }

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { client, ...renderHook(() => useOneTimeCredential<Material>(), { wrapper }) }
}

afterEach(cleanup)

describe('useOneTimeCredential', () => {
  it('starts empty', () => expect(setup().result.current.material).toBeNull())

  it('stores material from the current token', () => {
    const { result } = setup()
    const token = result.current.begin()
    let stored = false
    act(() => { stored = result.current.receive(token, material) })
    expect(stored).toBe(true)
    expect(result.current.material).toEqual(material)
  })

  it('never writes material to the query cache', () => {
    const { result, client } = setup()
    act(() => { result.current.receive(result.current.begin(), material) })
    expect(JSON.stringify(client.getQueryCache().getAll())).not.toContain('super-secret')
    expect(JSON.stringify(client.getMutationCache().getAll())).not.toContain('super-secret')
  })

  it('clear removes material and cancels outstanding tokens', () => {
    const { result } = setup()
    const token = result.current.begin()
    act(() => result.current.clear())
    let stored = true
    act(() => { stored = result.current.receive(token, material) })
    expect(stored).toBe(false)
    expect(result.current.material).toBeNull()
  })

  it('drops a late completion after cancellation then A -> B -> A reuse', () => {
    const { result } = setup()
    const first = result.current.begin()
    act(() => result.current.clear())
    const second = result.current.begin()
    act(() => { expect(result.current.receive(first, { accessKey: 'old', secretKey: 'old' })).toBe(false) })
    expect(result.current.material).toBeNull()
    act(() => { expect(result.current.receive(second, material)).toBe(true) })
    expect(result.current.material).toEqual(material)
  })

  it('a newer begin supersedes an older token', () => {
    const { result } = setup()
    const first = result.current.begin()
    result.current.begin()
    act(() => { expect(result.current.receive(first, material)).toBe(false) })
    expect(result.current.material).toBeNull()
  })

  it('stores nothing for a rejected attempt and admits only the retry token', () => {
    const { result } = setup()
    const rejected = result.current.begin()
    // The request failed: the caller never calls receive for it.
    expect(result.current.material).toBeNull()
    const retry = result.current.begin()
    act(() => { expect(result.current.receive(rejected, material)).toBe(false) })
    expect(result.current.material).toBeNull()
    act(() => { expect(result.current.receive(retry, material)).toBe(true) })
    expect(result.current.material).toEqual(material)
  })

  it('does not accept a token twice after material was replaced by clear', () => {
    const { result } = setup()
    const token = result.current.begin()
    act(() => { result.current.receive(token, material) })
    act(() => result.current.clear())
    act(() => { expect(result.current.receive(token, material)).toBe(false) })
    expect(result.current.material).toBeNull()
  })

  it('drops a late completion after unmount', () => {
    const { result, unmount } = setup()
    const token = result.current.begin()
    unmount()
    expect(result.current.receive(token, material)).toBe(false)
  })

  it('acknowledge removes the secret from the DOM before the follow-up runs', () => {
    function Probe({ after }: { after: (secretInDom: boolean) => void }) {
      const credential = useOneTimeCredential<Material>()
      return <div>
        <button onClick={() => { credential.receive(credential.begin(), material) }}>issue</button>
        <button onClick={() => credential.acknowledge(() => after(Boolean(document.body.textContent?.includes('super-secret'))))}>ack</button>
        {credential.material && <code>{credential.material.secretKey}</code>}
      </div>
    }
    const after = vi.fn()
    render(<Probe after={after} />)
    act(() => screen.getByText('issue').click())
    expect(screen.getByText('super-secret')).toBeTruthy()
    act(() => screen.getByText('ack').click())
    expect(after).toHaveBeenCalledWith(false)
    expect(screen.queryByText('super-secret')).toBeNull()
  })

  it('clear is idempotent and acknowledge works with nothing to clear', () => {
    const { result } = setup()
    act(() => { result.current.clear(); result.current.clear() })
    const after = vi.fn()
    act(() => result.current.acknowledge(after))
    expect(after).toHaveBeenCalledTimes(1)
    expect(result.current.material).toBeNull()
  })
})
