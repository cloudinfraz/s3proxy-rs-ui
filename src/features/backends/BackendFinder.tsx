import { ExactFinder } from '../find/exact-finder'
import { backendFinderProps } from './backend-lookup'
import type { Schema } from '../../api/control'

type BackendProjection = Schema['StorageBackendProjection']

/**
 * "Find backend by exact name" for a backend picker. A usable backend is handed to `choose` (the picker's
 * existing explicit choice, which keeps it visible off-page); a backend the picker cannot accept is refused
 * with the reason. It always sits inside a dialog form, so it renders no form of its own (`inForm`). `usableAuthModes` is given only where the picker disables unusable modes.
 */
export default function BackendFinder({ choose, usableAuthModes }: { choose: (id: string) => void; usableAuthModes?: readonly string[] }) {
  return <ExactFinder inForm {...backendFinderProps} onFound={(backend: BackendProjection) => {
    if (!backend.enabled) return `Backend "${backend.name}" is disabled and cannot be chosen.`
    if (usableAuthModes && !usableAuthModes.includes(backend.auth_mode)) return `Backend "${backend.name}" uses an authentication mode that routing cannot use here.`
    choose(backend.id)
    return `Backend "${backend.name}" found and selected.`
  }} />
}
