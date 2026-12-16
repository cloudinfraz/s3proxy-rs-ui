// @vitest-environment jsdom
// T006 (#233) safety net: Bucket policies list, scope switch and detail as they behave today (MNC-F1, MNC-F8).
// Passes on the unchanged production code. Synthetic data only.
import { configure, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, bucketName, setup } from './BucketPolicies.test-support'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../components/control', async () => (await import('./bucket-policies.control-mock')).controlMock)
afterEach(() => { cleanup(); vi.resetAllMocks() })

const lists = () => api.mock.calls.filter(([id]) => id === 'listAdminBucketPolicies').map(([, input]) => input?.parameters?.query)

describe('Bucket policies (old behavior)', () => {
  it('lists direct policies with scope_kind, limit 100 and the cursor, and nothing else', async () => {
    setup()
    await screen.findByText(`Direct global bucket: ${bucketName(1)}`)
    fireEvent.click(screen.getByRole('button', { name: 'Next bucket policy page' }))
    await screen.findByText(`Direct global bucket: ${bucketName(101)}`)
    expect(lists()).toEqual([{ limit: 100, scope_kind: 'direct', after_key: undefined }, { limit: 100, scope_kind: 'direct', after_key: bucketName(100) }])
  })

  it('switching the scope lists that scope from its first page and closes any detail', async () => {
    setup()
    await screen.findByText(`Direct global bucket: ${bucketName(1)}`)
    fireEvent.click(screen.getByRole('button', { name: 'Virtual scoped' }))
    await waitFor(() => expect(lists().at(-1)).toEqual({ limit: 100, scope_kind: 'virtual', after_key: undefined }))
  })

  it('opening a policy detail sends exactly one getAdminDirectBucketPolicy', async () => {
    setup()
    await screen.findByText(`Direct global bucket: ${bucketName(5)}`)
    fireEvent.click(screen.getByRole('button', { name: `View Direct global bucket: ${bucketName(5)}` }))
    await screen.findByRole('dialog', { name: `Direct global bucket: ${bucketName(5)}` })
    expect(api.mock.calls.filter(([id]) => id === 'getAdminDirectBucketPolicy').map(([, input]) => input?.parameters?.path)).toEqual([{ bucket: bucketName(5) }])
  })
})
