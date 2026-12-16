import { ApiError, installSessionToken } from '../../api/client'
import { readSessionWithEpoch } from '../../api/operations'

export type SessionValue = {
  authenticated: boolean
  csrf_token: string
  expires_at: string
}

export async function readSession({ signal, isTerminated }: { signal: AbortSignal; isTerminated: () => boolean }) {
  const { session: value, epoch } = await readSessionWithEpoch(signal)
  if (!value.authenticated) throw new ApiError(403, 'Sign in again.')
  if (!signal.aborted && !isTerminated()) installSessionToken(value.csrf_token, epoch)
  return { authenticated: value.authenticated, expires_at: value.expires_at }
}

export function millisecondsUntilExpiry(expiresAt: string, now = Date.now()) {
  const expiry = Date.parse(expiresAt)
  return Number.isFinite(expiry) ? Math.min(2_147_483_647, Math.max(0, expiry - now)) : 0
}