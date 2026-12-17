// @vitest-environment jsdom
// T021 (#248) safety net, written before the search: Refresh, Retry, paging and scope switch of Bucket policies as they behave today.
// Passes on the unchanged production code (MNC-F1). Synthetic data only.
import { cleanup, configure, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import { api, bucketName, setup } from './BucketPolicies.test-support'

configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../components/control', async () => (await import('./bucket-policies.control-mock')).controlMock)
afterEach(() => { cleanup(); vi.resetAllMocks() })

const lists = () => api.mock.calls.filter(([id]) => id === 'listAdminBucketPolicies').map(([, input]) => input?.parameters?.query)

describe('Bucket policies list requests without a search term (MNC-F1)', () => {
  it('Refresh on page 2 re-sends the same scope_kind, limit and cursor', async () => {
    setup()
    await screen.findByText(`Direct global bucket: ${bucketName(1)}`)
    fireEvent.click(screen.getByRole('button', { name: 'Next bucket policy page' }))
    await screen.findByText(`Direct global bucket: ${bucketName(101)}`)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(lists()).toHaveLength(3))
    expect(lists().at(-1)).toEqual({ limit: 100, scope_kind: 'direct', after_key: bucketName(100) })
  })
  it('a failed list shows the error and Retry sends the identical request', async () => {
    let fail = true
    setup(id => { if (id === 'listAdminBucketPolicies' && fail) { fail = false; return Promise.reject(new ApiError(500, 'The control service failed.')) } return undefined })
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    await screen.findByText(`Direct global bucket: ${bucketName(1)}`)
    expect(lists()).toEqual([{ limit: 100, scope_kind: 'direct', after_key: undefined }, { limit: 100, scope_kind: 'direct', after_key: undefined }])
  })
  it('Previous returns to page 1 and a scope switch from page 2 starts the other scope at page 1', async () => {
    setup()
    await screen.findByText(`Direct global bucket: ${bucketName(1)}`)
    fireEvent.click(screen.getByRole('button', { name: 'Next bucket policy page' }))
    await screen.findByText(`Direct global bucket: ${bucketName(101)}`)
    fireEvent.click(screen.getByRole('button', { name: 'Previous bucket policy page' }))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Next bucket policy page' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Next bucket policy page' }))
    await screen.findByText(`Direct global bucket: ${bucketName(101)}`)
    fireEvent.click(screen.getByRole('button', { name: 'Virtual scoped' }))
    await screen.findByText('Page 1')
    await waitFor(() => expect(lists().at(-1)).toEqual({ limit: 100, scope_kind: 'virtual', after_key: undefined }))
  })
  it('the exact bucket finder is offered in the Direct scope only', async () => {
    setup()
    await screen.findByText(`Direct global bucket: ${bucketName(1)}`)
    expect(screen.getByLabelText('Find by exact bucket name')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Virtual scoped' }))
    await waitFor(() => expect(screen.queryByLabelText('Find by exact bucket name')).toBeNull())
  })
})
