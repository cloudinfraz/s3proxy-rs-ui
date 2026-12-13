import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { completionGuard } from '../operations/state'

/**
 * Lifecycle for one-time credential material (new secret keys, rotated
 * secrets). The material lives only in this hook's state slot: never in
 * context, query data, refs, storage, URLs, logs or error text.
 *
 * Admission is by token: `begin()` before the request, `receive(token, ...)`
 * on completion. `clear()`, unmount, and any newer `begin()` invalidate older
 * tokens, so a late completion is dropped and its material is never stored.
 */
export function useOneTimeCredential<Material>() {
  const guard = useRef<ReturnType<typeof completionGuard> | null>(null)
  guard.current ??= completionGuard()
  const owner = guard.current
  const [material, setMaterial] = useState<Material | null>(null)

  useEffect(() => () => owner.cancel(), [owner])

  function clear() {
    owner.cancel()
    setMaterial(null)
  }

  return {
    material,
    begin: () => owner.begin(),
    receive: (token: number, value: Material) => {
      if (!owner.current(token)) return false
      setMaterial(value)
      return true
    },
    clear,
    /**
     * Removes the material from the DOM synchronously, then runs `after`
     * (for example navigation) so the secret is never present afterwards.
     */
    acknowledge: (after?: () => void) => {
      flushSync(clear)
      after?.()
    },
  }
}
