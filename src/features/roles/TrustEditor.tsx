import { Plus, Trash2 } from 'lucide-react'
import type { Schema } from '../../api/control'
import { ExactFinder } from '../find/exact-finder'
import { lookupKeyInvalidText } from '../find/lookup-key'
import { identityFinderProps, noIdentityText } from '../identities/identity-lookup'
import IdentityTypeahead from '../identities/IdentityTypeahead'
import { conditionOperators, emptyStatement, type TrustStatement } from './role-state'

export default function TrustEditor({ account, statements, identities, change, addPrincipal }: {
  account: string; statements: TrustStatement[]; identities: Schema['IdentityProjection'][]
  change: (statements: TrustStatement[]) => void
  /** Appends to the statement with this id on the CURRENT draft (a functional update owned by the draft's component). */
  addPrincipal: (statementId: string, principal: string) => void
}) {
  function update(index: number, patch: Partial<TrustStatement>) {
    change(statements.map((statement, position) => position === index ? { ...statement, ...patch } : statement))
  }
  const prefix = `arn:aws:iam::${account}:user/s3proxy/`
  const accountReady = /^[0-9]{12}$/.test(account)
  const pageValues = new Set(identities.map(identity => `${prefix}${identity.credential_id}`))
  return <div className="role-trust-editor">{statements.map((statement, index) => <fieldset key={statement.id} className="role-trust-statement">
    <legend>Statement {index + 1}</legend>
    <div className="role-inline-fields"><label>Effect<select value={statement.effect} onChange={event => update(index, { effect: event.target.value as 'Allow' | 'Deny' })}><option>Allow</option><option>Deny</option></select></label><button type="button" className="icon-button danger" title="Remove statement" aria-label={`Remove statement ${index + 1}`} disabled={statements.length === 1} onClick={() => change(statements.filter((_, position) => position !== index))}><Trash2 size={16} /></button></div>
    <label>Credential principals<select multiple required size={Math.min(4, Math.max(2, identities.length + statement.principals.filter(principal => !pageValues.has(principal)).length))} aria-label={`Statement ${index + 1} principals`} value={statement.principals} onChange={event => update(index, { principals: Array.from(event.target.selectedOptions, option => option.value) })}>{statement.principals.filter(principal => !pageValues.has(principal)).map(principal => <option key={principal} value={principal}>{principal.startsWith(prefix) ? principal.slice(prefix.length) : principal}</option>)}{identities.map(identity => <option key={identity.credential_id} value={`arn:aws:iam::${account}:user/s3proxy/${identity.credential_id}`}>{identity.s3_access_key}{!identity.enabled ? ' (disabled)' : ''}</option>)}</select></label>
    <IdentityTypeahead key={`typeahead:${statement.id}:${account}`} accessMode={null} labelSuffix={` (statement ${index + 1})`} selectedId="" disabled={!accountReady} onChoose={identity => {
      // Same ownership rule as the exact find: the principal goes to the statement that owns this typeahead (its key holds the stable id and the account).
      if (!statements.some(current => current.id === statement.id)) return `Identity "${identity.s3_access_key}" was not added: the statement was removed.`
      addPrincipal(statement.id, `${prefix}${identity.credential_id}`)
      return `Identity "${identity.s3_access_key}" added as a principal of statement ${index + 1}.`
    }} />
    <ExactFinder key={`${statement.id}:${account}`} inForm {...identityFinderProps} label={`Find principal by exact access key (statement ${index + 1})`} validate={value => accountReady && identityFinderProps.validate(value)} invalidText={accountReady ? lookupKeyInvalidText : 'Enter the 12-digit account ID first. The principal is built from it.'} onFound={({ accessKey, identity }) => {
      if (!identity) return noIdentityText
      // Owned by the statement's stable id: a result is written only to the statement that started the lookup, never to
      // whatever sits at its old position after statements were added or removed. (A removed statement unmounts its finder,
      // which aborts the lookup; the account is part of the key, so an account change does the same.)
      const principal = `${prefix}${identity.credential_id}`
      const owner = statements.find(current => current.id === statement.id)
      if (!owner) return `Identity "${accessKey}" was not added: the statement was removed.`
      addPrincipal(statement.id, principal)
      return `Identity "${accessKey}" added as a principal of statement ${index + 1}.`
    }} />
    {statement.conditions.map((condition, conditionIndex) => {
      const set = (patch: Partial<typeof condition>) => update(index, { conditions: statement.conditions.map((current, position) => position === conditionIndex ? { ...current, ...patch } : current) })
      return <div key={conditionIndex} className="role-condition"><label>Condition key<select value={condition.key} onChange={event => set({ key: event.target.value, operator: conditionOperators[event.target.value][0], value: '' })}>{Object.keys(conditionOperators).map(key => <option key={key}>{key}</option>)}</select></label><label>Operator<select value={condition.operator} onChange={event => set({ operator: event.target.value })}>{conditionOperators[condition.key].map(operator => <option key={operator}>{operator}</option>)}</select></label>
        <label>New value{condition.key === 'aws:SecureTransport' ? <select required value={condition.value} onChange={event => set({ value: event.target.value })}><option value="">Select value</option><option>true</option><option>false</option></select> : <input required type="password" autoComplete="new-password" spellCheck={false} value={condition.value} onChange={event => set({ value: event.target.value })} />}</label><button type="button" className="icon-button danger" title="Remove condition" aria-label={`Remove condition ${conditionIndex + 1} from statement ${index + 1}`} onClick={() => update(index, { conditions: statement.conditions.filter((_, position) => position !== conditionIndex) })}><Trash2 size={16} /></button></div>
    })}
    <button type="button" onClick={() => update(index, { conditions: [...statement.conditions, { operator: 'StringEquals', key: 'sts:ExternalId', value: '' }] })}><Plus size={15} /> Add condition</button>
  </fieldset>)}<button type="button" onClick={() => change([...statements, emptyStatement()])}><Plus size={15} /> Add statement</button></div>
}