// Shared synthetic setup of the role attach page tests (009 T005). Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import type { Schema } from '../../api/control'
import { policyDetail, policyPage, policyResponse, summary, wantedName } from '../policies/policy-find.fixtures'
import RoleDialog from './RoleDialog'

export type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
export const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
export type Override = (operationId: string, input?: Input) => Promise<unknown> | undefined

export const limits: Schema['IamRoleLimits'] = { min_duration_seconds: 3600, max_duration_seconds: 43200, max_retirement_batch: 1000, retained_count_cap: 1000, default_page_size: 100, max_page_size: 200 }
const role: Schema['AdminIamRole'] = { id: 'role-id', role_id: 'stable-role', account_id: '123456789012', role_path: '/', role_name: 'Reader', role_arn: 'arn:aws:iam::123456789012:role/Reader', resource_credential_id: '11111111-1111-4111-8111-111111111111', max_session_duration_seconds: 3600, enabled: true, lifecycle_revision: 1, trust_revision: 1, attachment_revision: 1, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }
export const attachedPolicy = summary(2)
export const roleDetail = (policies: Schema['AdminIamRolePolicy'][] = [{ id: attachedPolicy.id, name: attachedPolicy.name, revision: attachedPolicy.revision }]): Schema['AdminIamRoleDetail'] => ({ role, trust: { statements: [] }, policies, retained_sessions: { count: 0, truncated: false, deletion_eligible: false }, impact_token: 'impact', limits })

/** `listRolePolicyOptions` page: the same seven synthetic pages as the managed policy list, `{id, name, revision}` items. */
export function rolePolicyPage(afterId: string | undefined) {
  const page = policyPage(afterId)
  return { items: page.items.map(({ id, name, revision }) => ({ id, name, revision })), next_after_id: page.next_after_id }
}

export function setup({ override, operation = 'attach' }: { override?: Override; operation?: 'attach' | 'detach' } = {}) {
  const changed = vi.fn()
  const close = vi.fn()
  api.mockImplementation(async (operationId, input) => {
    const custom = override?.(operationId, input)
    if (custom) return custom
    if (operationId === 'listRolePolicyOptions') return rolePolicyPage(input?.parameters?.query?.after_id as string | undefined)
    if (operationId === 'getAdminRole') return roleDetail()
    if (operationId === 'getPolicy') {
      const name = input?.parameters?.path?.name
      if (name === wantedName) return policyResponse()
      if (name === summary(5).name) return policyResponse(summary(5))
      if (name === attachedPolicy.name) return policyResponse(attachedPolicy)
      throw new ApiError(404, 'The requested resource no longer exists. Refresh and try again.')
    }
    if (operationId === 'getAdminPolicy') { const id = input?.parameters?.path?.policy_id; return policyDetail([summary(5), attachedPolicy].find(item => item.id === id) ?? undefined) }
    if (operationId === 'attachReviewedRolePolicy') return { detail: roleDetail(), retired_sessions: null }
    throw new Error(`unexpected request ${operationId}`)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const dialog = (initial: Schema['AdminIamRoleDetail']): ReactElement => <QueryClientProvider client={client}><RoleDialog operation={operation} initial={initial} limits={limits} close={close} changed={changed} /></QueryClientProvider>
  const view = render(dialog(roleDetail()))
  /** Re-renders the dialog with newer parent data (for example after a conflict recovery). */
  return { changed, close, client, rerenderWith: (initial: Schema['AdminIamRoleDetail']) => view.rerender(dialog(initial)) }
}
