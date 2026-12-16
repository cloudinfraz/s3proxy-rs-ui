import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import type { PolicyDetail } from './policy-state'

/** Declared pattern of a policy name in the pinned contract (`PolicyResponse.name`, create request). */
export const policyNamePattern = /^[a-zA-Z0-9_.-]{1,128}$/
/** The same pattern for the HTML `pattern` attribute (anchored by the browser, valid in `v` mode). */
export const policyNameInputPattern = '[a-zA-Z0-9_.\\-]{1,128}'
export const policyNameMaxLength = 128
export const policyNameRule = 'Exact name: 1 to 128 letters, digits, underscores (_), dots (.) or hyphens (-).'
export const policyNameInvalidText = 'Not looked up. A policy name has 1 to 128 letters, digits, underscores (_), dots (.) or hyphens (-).'

export function isPolicyName(value: string) {
  return policyNamePattern.test(value)
}

/** Not-found wording. "case-sensitive" is added only after the backend confirms it (BR-0). */
export function policyNotFoundText(name: string) {
  return `No policy is named "${name}". The match is exact.`
}

function invalidResponse() {
  return new ApiError(502, 'The control service returned an invalid response.', null, 'invalid-response')
}

/**
 * Finds one policy by exact name with reads the pinned contract declares: `getPolicy(name)` for the id,
 * then the existing detail read `getAdminPolicy(id)` (it carries `revision`, which the attach review
 * needs). Two bounded reads per explicit operator action; never a list page.
 */
export async function findPolicyByName(name: string, signal: AbortSignal): Promise<PolicyDetail> {
  if (!isPolicyName(name)) throw new ApiError(400, 'The request is invalid. Review the entered values and try again.')
  const found = await invokeOperation('getPolicy', { parameters: { path: { name } }, signal })
  signal.throwIfAborted()
  if (typeof found?.id !== 'string' || found.name !== name) throw invalidResponse()
  const detail = await invokeOperation('getAdminPolicy', { parameters: { path: { policy_id: found.id } }, signal })
  if (detail?.policy?.id !== found.id || detail.policy.name !== name) throw invalidResponse()
  return detail
}

/** The finder props every policy picker shares (the rule, the invalid text, the validation and the lookup). */
export const policyFinderProps = {
  label: 'Find policy by exact name',
  pattern: policyNameInputPattern,
  maxLength: policyNameMaxLength,
  rule: policyNameRule,
  invalidText: policyNameInvalidText,
  notFoundText: policyNotFoundText,
  validate: isPolicyName,
  lookup: findPolicyByName,
} as const
