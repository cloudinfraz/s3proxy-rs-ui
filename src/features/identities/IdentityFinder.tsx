import type { Schema } from '../../api/control'
import { ExactFinder, type ExactFinderControl } from '../find/exact-finder'
import { identityFinderProps, noIdentityText, type FoundIdentity } from './identity-lookup'
import type { Ref } from 'react'

type Identity = Schema['IdentityProjection']

/**
 * "Find identity by exact access key". It holds no query hook. `choose` applies a usable identity (select it or open it) and `refuse`
 * names why a found identity cannot be accepted here (nothing is applied then). `credential_id: null` gets the
 * neutral text of owner decision Q11.
 */
export default function IdentityFinder({ choose, refuse, foundText, label, inForm, controlRef }: {
  choose: (identity: Identity) => void
  refuse?: (identity: Identity) => string | null
  foundText?: (accessKey: string) => string
  label?: string
  inForm?: boolean
  controlRef?: Ref<ExactFinderControl>
}) {
  return <ExactFinder {...identityFinderProps} label={label ?? identityFinderProps.label} inForm={inForm} controlRef={controlRef} onFound={({ accessKey, identity }: FoundIdentity) => {
    if (!identity) return noIdentityText
    const reason = refuse?.(identity)
    if (reason) return reason
    choose(identity)
    return foundText ? foundText(accessKey) : `Identity "${accessKey}" found and selected.`
  }} />
}
