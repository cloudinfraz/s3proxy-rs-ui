import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { mutationRequest, type RoleDetail, type RoleDraft, type RoleOperation, type RolePolicy } from './role-state'

/** Generated reviewed-role operations; bodies are built from the reviewed detail and the draft. */
export function invokeRoleMutation(operation: Exclude<RoleOperation, 'create'>, draft: RoleDraft, detail: RoleDetail, policy?: RolePolicy) {
  const parameters = { path: { role_id: detail.role.id } }
  switch (operation) {
    case 'trust': return invokeOperation('replaceReviewedRoleTrust', { parameters, body: mutationRequest('trust', draft, detail, policy).body as Schema['ReviewRoleTrustRequest'] })
    case 'settings': return invokeOperation('updateReviewedRoleSettings', { parameters, body: mutationRequest('settings', draft, detail, policy).body as Schema['ReviewRoleSettingsRequest'] })
    case 'enabled': return invokeOperation('setReviewedRoleEnabled', { parameters, body: mutationRequest('enabled', draft, detail, policy).body as Schema['ReviewRoleEnabledRequest'] })
    case 'retire': return invokeOperation('retireReviewedRoleSessions', { parameters, body: mutationRequest('retire', draft, detail, policy).body as Schema['ReviewRoleRetirementRequest'] })
    case 'delete': return invokeOperation('deleteReviewedRole', { parameters, body: mutationRequest('delete', draft, detail, policy).body as Schema['ReviewRoleDeleteRequest'] })
    case 'attach': return invokeOperation('attachReviewedRolePolicy', { parameters, body: mutationRequest('attach', draft, detail, policy).body as Schema['ReviewRolePolicyRequest'] })
    case 'detach': return invokeOperation('detachReviewedRolePolicy', { parameters, body: mutationRequest('detach', draft, detail, policy).body as Schema['ReviewRolePolicyRequest'] })
  }
}
