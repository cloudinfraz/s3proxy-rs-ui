/**
 * Managed policy write limits declared by the pinned contract (contracts/admin-openapi.json) on
 * AdminPolicyCreateRequest / CreatePolicyRequest (name, description) and UpdatePolicyRequest /
 * AdminPolicyUpdate (description). policy-limits.contract.test.ts fails if these drift from the pin.
 * Response descriptions are NOT bounded (legacy rows may exceed the write limit), so these apply
 * to what the user types, never to what the server returns.
 */
export const POLICY_NAME_MAX = 128
export const POLICY_DESCRIPTION_MAX = 1000
export const POLICY_NAME_PATTERN = '[a-zA-Z0-9_.-]{1,128}'

/** HTML `pattern` form of the same expression; browsers compile it with the v flag, where a literal `-` in a class must be escaped. */
export const POLICY_NAME_HTML_PATTERN = '[a-zA-Z0-9_.\\-]{1,128}'

/** The contract counts Unicode characters (code points), not UTF-16 code units. */
export const characterCount = (value: string) => { let n = 0; for (const _ of value) n++; return n }

const namePattern = new RegExp(`^${POLICY_NAME_PATTERN}$`)

export function policyNameError(name: string): string | null {
  if (!name) return null
  if (characterCount(name) > POLICY_NAME_MAX) return `Policy name must be at most ${POLICY_NAME_MAX} characters.`
  return namePattern.test(name) ? null : 'Policy name may contain only letters, digits, underscore, period, and hyphen.'
}

export function policyDescriptionError(description: string): string | null {
  return characterCount(description) > POLICY_DESCRIPTION_MAX ? `Description must be at most ${POLICY_DESCRIPTION_MAX} characters.` : null
}

/** A stored description longer than the write limit (legacy row) that the user has not edited. */
export const isUneditedLegacyDescription = (draft: string, stored: string | null | undefined) =>
  characterCount(draft) > POLICY_DESCRIPTION_MAX && draft === (stored ?? '')
