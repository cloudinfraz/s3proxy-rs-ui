import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronLeft, ChevronRight, Clipboard, RefreshCw } from 'lucide-react'
import { Link } from 'react-router'
import { controlQueries } from '../../api/control'
import { DataTable, ErrorBanner, Page, RefreshButton } from '../../components/control'
import { RoleNameSearch } from '../roles/RoleNameSearch'
import { roleNameSearchDeclared, roleSearchOrderText, roleSearchScopeText } from '../roles/role-search'
import { useRoleList } from '../roles/use-role-list'
import { deriveStsReadiness, guidanceExamples } from './sts-state'
import './sts.css'

function CopyBlock({ id, label, value }: { id: string; label: string; value: string }) {
  const [copied, setCopied] = useState<string | null>(null)
  const [error, setError] = useState(false)

  async function copy() {
    setError(false)
    try {
      await navigator.clipboard.writeText(value)
      setCopied(id)
    } catch {
      setCopied(null)
      setError(true)
    }
  }

  return <div className="sts-code-block"><div className="sts-code-heading"><span>{label}</span><button className="icon-button" type="button" title={`Copy ${label}`} aria-label={`Copy ${label}`} onClick={() => { void copy() }}>{copied === id ? <Check size={16} /> : <Clipboard size={16} />}</button></div><pre><code>{value}</code></pre><span className="visually-hidden" role="status">{copied === id ? `${label} copied` : error ? `${label} could not be copied` : ''}</span></div>
}

const focusMargin = 8

/** Whether the focused control is inside the viewport, below the sticky top bar, and its center is not covered (WCAG 2.4.11). */
function focusInteractable(focused: HTMLElement) {
  const rect = focused.getBoundingClientRect()
  const topBar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0
  // jsdom has no hit testing; a browser always does.
  const hit = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) : focused
  return rect.top >= topBar && rect.bottom <= window.innerHeight && hit !== null && focused.contains(hit)
}

function pageFocus() {
  const focused = document.activeElement
  return focused instanceof HTMLElement && focused.closest('.page') ? focused : null
}

type FocusView = { interactable: boolean; scrollY: number }

function measureFocusView(view: FocusView) {
  const focused = pageFocus()
  view.interactable = focused !== null && focusInteractable(focused)
  view.scrollY = window.scrollY
}

function restoreFocusView(view: FocusView) {
  // A scroll that the last measurement has not seen yet (its event is delivered a frame later) is the user's, never ours: re-measure.
  if (window.scrollY !== view.scrollY) return measureFocusView(view)
  const focused = pageFocus()
  if (focused === null || !view.interactable || focusInteractable(focused)) return
  const rect = focused.getBoundingClientRect()
  const topBar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0
  const delta = rect.bottom > window.innerHeight ? rect.bottom - window.innerHeight + focusMargin : rect.top - topBar - focusMargin
  window.scrollBy({ top: delta, behavior: 'instant' })
  view.scrollY = window.scrollY
}

/**
 * Content that arrives or changes above a focused control (late capabilities, an error banner) pushes it down without any scroll,
 * which can leave it outside the viewport or under the top bar (WCAG 2.4.11). The DOM order and the announced status stay untouched.
 * The page is only corrected when the control was interactable at the last known scroll position, resize or focus and a layout change
 * took that away: a user who scrolled away on purpose, or a background refresh that changed nothing, never moves the page.
 */
function useKeepFocusVisible(...changes: unknown[]) {
  const view = useRef<FocusView>({ interactable: false, scrollY: 0 })
  useEffect(() => {
    const current = view.current
    const measure = () => { measureFocusView(current) }
    // The scroll event of our own correction (scrollY already recorded) must not re-measure after a later layout change.
    const measureScroll = () => { if (window.scrollY !== current.scrollY) measure() }
    measure()
    window.addEventListener('scroll', measureScroll, { passive: true })
    window.addEventListener('resize', measure)
    document.addEventListener('focusin', measure)
    // Layout that settles after the render (wrapped text, late rows) changes the page size without any state change here.
    const page = document.querySelector('.page')
    const observer = page && typeof ResizeObserver === 'function' ? new ResizeObserver(() => { restoreFocusView(current) }) : null
    if (page) observer?.observe(page)
    return () => { window.removeEventListener('scroll', measureScroll); window.removeEventListener('resize', measure); document.removeEventListener('focusin', measure); observer?.disconnect() }
  }, [])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run exactly when the content above the control changed
  useLayoutEffect(() => { restoreFocusView(view.current) }, changes)
}

export default function TemporaryCredentialsPage() {
  const { roles, cursors, committed: search, searching, termRejected, nextCursor, status, refetch, forgetRestart } = useRoleList({ list: 'sts-page', search: 'sts-search', requireLimits: false })
  const capabilities = useQuery(controlQueries.capabilities)
  const currentCapabilities = capabilities.isError ? null : capabilities.data
  const state = currentCapabilities ? deriveStsReadiness(currentCapabilities) : null
  useKeepFocusVisible(capabilities.status, capabilities.isFetching, roles.isError)
  const examples = currentCapabilities ? guidanceExamples(currentCapabilities) : null

  return <Page title="Temporary credentials" subtitle="AssumeRole readiness, client endpoints, and role session boundaries" action={<RefreshButton pending={capabilities.isFetching || roles.isFetching} refresh={() => { void capabilities.refetch(); refetch() }} />}>
    {capabilities.isError && <ErrorBanner error={capabilities.error} retry={() => { void capabilities.refetch() }} />}
    {!termRejected && roles.isError && <ErrorBanner error={roles.error} retry={refetch} />}

    <section className="sts-section" aria-labelledby="sts-readiness-heading">
      <div className="section-heading"><h2 id="sts-readiness-heading">AssumeRole readiness</h2>{state && <span className={`sts-status sts-status-${state.code}`}>{state.ready ? 'Ready' : 'Not ready'}</span>}</div>
      {capabilities.isPending && <p role="status">Loading runtime capabilities...</p>}
      {state && <><h3>{state.title}</h3><p>{state.detail}</p><dl className="sts-facts"><dt>STS transport</dt><dd>{currentCapabilities?.sts_enabled ? 'Enabled' : 'Disabled'}</dd><dt>IAM AssumeRole</dt><dd>{currentCapabilities?.iam_assume_role_enabled ? 'Enabled' : 'Disabled'}</dd><dt>IAM account</dt><dd>{currentCapabilities?.iam_account_configured ? 'Configured' : 'Not configured'}</dd></dl></>}
    </section>

    {currentCapabilities && <section className="sts-section" aria-labelledby="sts-endpoints-heading"><h2 id="sts-endpoints-heading">Client endpoints</h2><dl className="sts-endpoints"><dt>STS issuance endpoint</dt><dd>{currentCapabilities.public_sts_endpoint ?? 'Not configured'}</dd><dt>Public S3 data endpoint</dt><dd>{currentCapabilities.public_s3_endpoint ?? 'Not configured'}</dd></dl><p>AssumeRole issuance is signed for service <code>sts</code>. Temporary S3 requests are signed for service <code>s3</code>. These client endpoints are configured independently and are not inferred from this control page.</p></section>}

    <section className="sts-section" aria-labelledby="sts-duration-heading"><div className="section-heading"><div><h2 id="sts-duration-heading">Session duration</h2><p>An AssumeRole request that omits duration uses the fixed 3600-second default. Each role has a configurable role-specific maximum.</p></div><Link className="secondary-link" to="/iam-roles">Manage IAM roles</Link></div>
      {roleNameSearchDeclared && <RoleNameSearch value={search.input} onChange={search.setInput} onSubmit={search.submit} onClear={search.clear} invalid={termRejected} status={status} />}
      {searching !== null && <div className="role-search-scope"><p><strong>{roleSearchScopeText(searching)}</strong></p><p>{roleSearchOrderText}</p></div>}
      {!termRejected && <DataTable rows={roles.data?.items ?? []} rowKey={role => role.id} loading={roles.isPending} columns={[
        { label: 'Role', value: role => `${role.role_path}${role.role_name}` },
        { label: 'Status', value: role => role.enabled ? 'Enabled' : 'Disabled' },
        { label: 'Maximum duration', value: role => `${role.max_session_duration_seconds} seconds` },
        { label: 'Workflow', value: () => <Link to="/iam-roles">Review role</Link> },
      ]} />}
      {!termRejected && <div className="sts-pagination"><button className="icon-button" title="Previous role page" aria-label="Previous role page" disabled={!cursors.canPrevious || roles.isFetching} onClick={cursors.previous}><ChevronLeft size={16} /></button><span>Page {cursors.page}</span><button className="icon-button" title="Next role page" aria-label="Next role page" disabled={!cursors.canAdvance(nextCursor) || roles.isFetching} onClick={() => { if (cursors.advance(nextCursor)) forgetRestart() }}><ChevronRight size={16} /></button></div>}
    </section>

    {examples && <section className="sts-section" aria-labelledby="sts-client-heading"><h2 id="sts-client-heading">AWS client configuration</h2><p>Supply the long-term S3 credential only to the STS client outside the browser. Use all three returned temporary credential fields for S3 requests.</p><div className="sts-code-grid"><CopyBlock id="cli-issue" label="AWS CLI: issue credentials" value={examples.cliAssumeRole} /><CopyBlock id="cli-s3" label="AWS CLI: use credentials with S3" value={examples.cliS3} /><CopyBlock id="javascript" label="AWS SDK for JavaScript v3" value={examples.javascript} /></div></section>}

    <section className="sts-section" aria-labelledby="sts-revocation-heading"><h2 id="sts-revocation-heading">Credential changes and retirement</h2><dl className="sts-guidance"><dt>Parent credential revision</dt><dd>Invalidates sessions issued from the previous parent revision.</dd><dt>Role owner or lifecycle revision</dt><dd>Invalidates sessions issued under the previous role lifecycle.</dd><dt>Trust policy</dt><dd>Controls future issuance and does not independently retire an existing session.</dd><dt>Role and managed policies</dt><dd>Change the permissions evaluated for active sessions.</dd><dt>Role retirement</dt><dd>Disable the role, then use bounded retirement batches from the IAM role workflow.</dd></dl><Link className="secondary-link" to="/iam-roles"><RefreshCw size={15} /> Open role retirement</Link></section>
  </Page>
}
