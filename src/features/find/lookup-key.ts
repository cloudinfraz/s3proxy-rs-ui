import type { ExactFinderProps } from './exact-finder'

/**
 * Input rule of an exact lookup whose key the pinned contract declares as a plain string with no pattern
 * (access key, backend name, bucket name). The contract is not claimed to say more, so the finder only
 * refuses what can never be a pasted name: empty, over 255 characters (a UI bound, not a contract limit),
 * control characters or line breaks, and a space at either end (almost always a copy-paste artifact).
 */
export const lookupKeyMaxLength = 255
export const lookupKeyRule = 'Exact value: 1 to 255 characters, as shown in the list.'
export const lookupKeyInvalidText = 'Not looked up. Enter the name exactly as shown: 1 to 255 characters, no line breaks, no space at either end.'

export function isLookupKey(value: string) {
  return value.length >= 1 && value.length <= lookupKeyMaxLength && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value)
}

/** The finder props that every key-or-name finder without a declared pattern shares. */
export const lookupKeyFinderProps = {
  maxLength: lookupKeyMaxLength,
  rule: lookupKeyRule,
  invalidText: lookupKeyInvalidText,
  validate: isLookupKey,
} satisfies Partial<ExactFinderProps<unknown>>
