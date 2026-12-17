import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2, Power } from 'lucide-react'
import { ApiError, isIndeterminateMutationError } from '../../api/client'
import { isStaleCsrf, STALE_CSRF_MESSAGE } from '../../api/stale-csrf'
import { controlQueries, type Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import { DataTable, DestructiveDialog, ErrorBanner, Modal, OneTimeSecretDialog, Page, RefreshButton } from '../../components/control'
import { CompleteListFilter } from '../find/complete-list-filter'
import { completionGuard } from './state'

type KeyAction = { key: Schema['AdminApiKeySummary']; kind: 'delete' | 'toggle' }

export default function AdminKeysPage() {
  const query = useQuery(controlQueries.keys)
  const client = useQueryClient()
  const [creating, setCreating] = useState(false)
  const [secret, setSecret] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const [creationIndeterminate, setCreationIndeterminate] = useState(false)
  const [action, setAction] = useState<KeyAction | null>(null)
  const guard = useRef(completionGuard())
  useEffect(() => { const owner = guard.current; return () => owner.cancel() }, [])

  function dismiss() {
    guard.current.cancel()
    setCreating(false)
    setSecret(null)
    setPending(false)
    setError(null)
    setCreationIndeterminate(false)
    setAction(null)
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = new FormData(event.currentTarget)
    const days = String(form.get('expires_in_days') ?? '')
    const body: Schema['CreateAdminApiKeyRequest'] = { key_name: String(form.get('key_name')), description: String(form.get('description') || '') || null, expires_in_days: days ? Number(days) : null, created_by: 'browser-ui' }
    const request = guard.current.begin()
    setPending(true)
    setError(null)
    setCreationIndeterminate(false)
    try {
      const result = await invokeOperation('createAdminKey', { body })
      void invalidateControl(client)
      if (!guard.current.current(request)) return
      if (!result.api_key) throw new Error('The server did not return a one-time key')
      setSecret(result.api_key)
      setCreating(false)
    } catch (cause) {
      if (guard.current.current(request) && isIndeterminateMutationError(cause)) {
        setCreationIndeterminate(true)
        setError(new Error('Admin key creation may have completed, but the one-time key was not received. Refresh the key list; if this name exists, delete it before creating a replacement.'))
        void invalidateControl(client)
      } else if (guard.current.current(request)) setError(new Error(isStaleCsrf(cause) ? STALE_CSRF_MESSAGE : cause instanceof ApiError ? `Admin key creation failed (HTTP ${cause.status})` : 'Admin key creation failed'))
    } finally {
      if (guard.current.current(request)) setPending(false)
    }
  }

  async function confirm() {
    if (!action || pending) return
    const request = guard.current.begin()
    setPending(true)
    setError(null)
    try {
      if (action.kind === 'delete') await invokeOperation('deleteAdminKey', { parameters: { path: { key_name: action.key.key_name } } })
      else await invokeOperation('updateAdminKey', { parameters: { path: { key_name: action.key.key_name } }, body: { enabled: !action.key.enabled } })
      void invalidateControl(client)
      if (guard.current.current(request)) dismiss()
    } catch (cause) {
      if (guard.current.current(request)) setError(new Error(isStaleCsrf(cause) ? STALE_CSRF_MESSAGE : cause instanceof ApiError ? `Admin key update failed (HTTP ${cause.status})` : 'Admin key update failed'))
    } finally {
      if (guard.current.current(request)) setPending(false)
    }
  }

  return <Page title="Admin keys" action={<div className="page-actions"><RefreshButton pending={query.isFetching} refresh={() => { void query.refetch() }} /><button className="primary" onClick={() => { dismiss(); setCreating(true) }}><Plus size={17} /> Create admin key</button></div>}>
    {query.isError && <ErrorBanner error={query.error} retry={() => { void query.refetch() }} />}
    {(!query.isError || query.data) && <CompleteListFilter rows={query.data ?? []} noun="API keys" label="Filter API keys" fields={key => [key.key_name]}>{visible => <DataTable rows={visible} rowKey={key => key.id} loading={query.isPending} columns={[
      { label: 'Name', value: key => key.key_name }, { label: 'Status', value: key => key.status },
      { label: 'Expires', value: key => key.expires_at ?? 'Never' }, { label: 'Last used', value: key => key.last_used_at ?? 'Never' },
      { label: 'Actions', value: key => <div className="row-actions"><button className="icon-button" title={key.enabled ? 'Disable key' : 'Enable key'} aria-label={`${key.enabled ? 'Disable' : 'Enable'} ${key.key_name}`} onClick={() => { dismiss(); setAction({ key, kind: 'toggle' }) }}><Power size={17} /></button><button className="icon-button danger" title="Delete key" aria-label={`Delete ${key.key_name}`} onClick={() => { dismiss(); setAction({ key, kind: 'delete' }) }}><Trash2 size={17} /></button></div> },
    ]} />}</CompleteListFilter>}
    {creating && <Modal title="Create admin key" description="New administrative access" onClose={dismiss} pending={pending}><form className="operation-form" onSubmit={create}><label>Name<input name="key_name" required maxLength={100} autoComplete="off" /></label><label>Description<input name="description" maxLength={500} /></label><label>Expires in days<input name="expires_in_days" type="number" min={1} step={1} /></label>{error && <ErrorBanner error={error} />}<div className="dialog-actions"><button type="button" disabled={pending} onClick={dismiss}>Cancel</button><button className="primary" disabled={pending || creationIndeterminate}>{pending ? 'Creating...' : 'Create key'}</button></div></form></Modal>}
    {secret && <OneTimeSecretDialog title="One-time admin key" description="This key will not be available after acknowledgement." acknowledge={dismiss}><code className="one-time-key">{secret}</code></OneTimeSecretDialog>}
    {action && <DestructiveDialog title={`${action.kind === 'delete' ? 'Delete' : action.key.enabled ? 'Disable' : 'Enable'} admin key`} description={action.kind === 'delete' ? 'Permanently revokes this administrative credential and its sessions. This cannot be undone.' : action.key.enabled ? 'Revokes administrative access for this key and its sessions. You may lose your current session.' : 'Restores administrative access for this key.'} confirmLabel={`${action.kind === 'delete' ? 'Delete' : action.key.enabled ? 'Disable' : 'Enable'} ${action.key.key_name}`} pending={pending} onClose={dismiss} onConfirm={() => { void confirm() }}><p className="confirmation-name">{action.key.key_name}</p>{error && <ErrorBanner error={error} />}</DestructiveDialog>}
  </Page>
}