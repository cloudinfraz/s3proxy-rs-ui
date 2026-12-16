/// <reference types="node" />

// Deployed cleanup smoke (profile `cleanup-smoke`, UICLEANUP-LIVE). One scenario per viewport against run-owned,
// metadata-only fixtures on an approved dev target. See docs/testing.md#cleanup-smoke-profile for scope, the real
// versus synthetic split, and the prerequisites. Output is limited to fixed, allowlisted marker lines and generic
// stage-coded failures: no keys, tokens, cookies, request or response bodies are ever printed.

import { devices, expect, test, type Page, type Request } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import type { components } from '../../src/api/schema'

type Schema = components['schemas']
type PolicyPage = Schema['AdminPolicyPage']
type PolicyDetail = Schema['AdminPolicyDetail']
type IdentityPage = Schema['IdentityProjectionPage']
type Identity = Schema['IdentityProjection']
type IdentityReview = Schema['AdminIdentityDeletionReview']

const browserOrigin = new URL(process.env.UI_E2E_BASE_URL ?? 'http://127.0.0.1:4174').origin
const controlOrigin = new URL(process.env.UI_E2E_CONTROL_BASE_URL ?? browserOrigin).origin
const runId = /^[0-9]{1,12}-[0-9]{1,6}$/.test(process.env.UI_E2E_RUN_ID ?? '') ? process.env.UI_E2E_RUN_ID as string : `local-${randomUUID().slice(0, 8)}`
const pageLimit = 100
const helperTimeoutMs = 10_000
/**
 * Per-viewport budgets. The workflow deadline is followed by the stop barrier (in-flight helpers aborted and awaited,
 * at most one helper timeout), then reconciliation under its own fixed budget: at most 13 fixtures x 4 bounded requests,
 * all inside cleanupBudgetMs (anything left is reported as cleanup pending). Two viewports fit the 600 s Job deadline.
 */
const workflowDeadlineMs = 120_000
const cleanupBudgetMs = 90_000
const testTimeoutMs = workflowDeadlineMs + helperTimeoutMs + cleanupBudgetMs + 20_000
const reviewPayloadBudget = 1024
const allowDocument = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 's3:ListAllMyBuckets', Resource: 'arn:aws:s3:::*' }] })
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** Server-generated S3 access keys (backend d00ebd7). The spec never sends or invents one. */
const accessKeyPattern = /^AKIA[A-Z0-9]{16}$/

/** The fixed acceptance steps of one viewport, in execution order. The wrapper requires exactly these, once each. */
const cleanupSteps = [
  'PRE-isolation',
  'A14-policy-create',
  'A1-policy-page-scope',
  'A2-policy-cancel',
  'A2-policy-refresh',
  'A4-policy-recheck-refusal',
  'A8-policy-already-gone',
  'A3-policy-reviewed-delete',
  'A9-policy-result-focus',
  'A14-policy-single-delete',
  'A14-identity-create',
  'A1-identity-page-scope',
  'A2-identity-view-transition',
  'A2-identity-cancel',
  'A8-identity-already-gone',
  'A5-identity-reviewed-delete',
  'A6-identity-stale-review',
  'A6-identity-explicit-retry',
  'A9-identity-result-focus',
  'A14-identity-single-delete',
  'SENTINELS-unchanged',
  'CLEANUP-ledger-reconciled',
] as const
type StepId = (typeof cleanupSteps)[number]

let adminKey = ''

class StageFailure extends Error {}
const fail = (stage: string): never => { throw new StageFailure(`Live cleanup smoke failed at ${stage}; diagnostics suppressed`) }
function check(condition: boolean, stage: string): asserts condition { if (!condition) fail(stage) }

/** Allowlisted progress line; holds only the run id, viewport and a fixed step id. */
function marker(viewport: string, step: StepId) {
  console.log(`UICLEANUP-LIVE run=${runId} profile=cleanup-smoke viewport=${viewport} step=${step} result=passed`)
}

// ---------------------------------------------------------------------------------------------------------------
// Fixture ledger. A creation intent (kind, alias, non-secret handle) is printed BEFORE the create request is sent,
// and the stable UUID is printed the moment creation is confirmed, so the wrapper keeps a recovery record even if
// the pod dies mid-request. An intent that never resolves to a UUID cannot be proven owned: the run fails closed and
// the dataset owner recovers it by its handle; nothing is ever swept by name prefix.
// ---------------------------------------------------------------------------------------------------------------

type Kind = 'policy' | 'identity'
type Fixture = { kind: Kind; alias: string; id: string; name: string }
type Intent = { kind: Kind; alias: string; handle: string; state: 'pending' | 'registered' | 'unresolved' }
type Phase = 'workflow' | 'cleanup' | 'closed'

class Ledger {
  readonly fixtures: Fixture[] = []
  readonly intents: Intent[] = []
  /** Ids seen on the first pages before any creation. Create is an upsert, so a fixture must never resolve to one of these. */
  readonly preexisting = new Set<string>()
  /** Run-owned dependency edges made by the declared attachment race: identity alias -> policy alias -> confirmed or unknown outcome. */
  readonly attachments = new Map<string, Map<string, 'attached' | 'indeterminate'>>()
  phase: Phase = 'workflow'
  private readonly stopSignal = new AbortController()
  private readonly inflight = new Set<Promise<unknown>>()
  private cleanupDeadline = 0
  constructor(readonly viewport: string) {}

  intend(kind: Kind, alias: string, handle: string) {
    check(this.phase === 'workflow', `ledger-intent-after-stop-${alias}`)
    check(/^[A-Za-z0-9]{3,64}$/.test(handle) && !this.intents.some(intent => intent.alias === alias || intent.handle === handle), `ledger-intent-${alias}`)
    if (this.intents.length >= 16) fail('ledger-budget')
    this.intents.push({ kind, alias, handle, state: 'pending' })
    console.log(`UICLEANUP-INTENT run=${runId} viewport=${this.viewport} kind=${kind} alias=${alias} handle=${handle}`)
  }

  /** Registers the stable UUID of a confirmed creation. `handle` is what the create response echoed (policy name or Azure account). */
  register(kind: Kind, alias: string, id: unknown, name: unknown, handle: unknown) {
    const intent = this.intents.find(candidate => candidate.alias === alias)
    check(intent !== undefined && intent.state === 'pending' && intent.kind === kind && intent.handle === handle, `ledger-register-${alias}`)
    check(typeof id === 'string' && uuidPattern.test(id) && typeof name === 'string' && name.length > 0, `ledger-register-${alias}`)
    check(kind === 'policy' || accessKeyPattern.test(name), `ledger-register-${alias}`)
    check(!this.preexisting.has(id), `ledger-preexisting-${alias}`)
    check(!this.fixtures.some(fixture => fixture.id === id || fixture.alias === alias), `ledger-duplicate-${alias}`)
    const fixture = { kind, alias, id, name }
    this.fixtures.push(fixture)
    intent.state = 'registered'
    console.log(`UICLEANUP-LEDGER run=${runId} viewport=${this.viewport} kind=${kind} alias=${alias} id=${id}`)
    return fixture
  }

  get(alias: string) { return this.fixtures.find(fixture => fixture.alias === alias) ?? fail(`ledger-missing-${alias}`) }
  /** A registered fixture of the expected kind, by stable UUID; nothing else may be targeted. */
  ownsId(id: string, kind?: Kind) { return this.fixtures.some(fixture => fixture.id === id && (kind === undefined || fixture.kind === kind)) }
  ownsKey(accessKey: string) { return this.fixtures.some(fixture => fixture.kind === 'identity' && fixture.name === accessKey) }
  ownsName(name: string) { return this.fixtures.some(fixture => fixture.name === name) }
  unresolved() { return this.intents.filter(intent => intent.state !== 'registered').map(intent => intent.alias) }

  /** Runs one helper request: blocked once the workflow is stopped, aborted by the stop barrier, bounded by its phase budget. */
  async track<T>(phase: Exclude<Phase, 'closed'>, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    check(this.phase === phase, 'helper-phase-closed')
    const remaining = phase === 'cleanup' ? this.cleanupDeadline - Date.now() : helperTimeoutMs
    check(remaining > 0, 'cleanup-budget-exhausted')
    const signals = [AbortSignal.timeout(Math.min(helperTimeoutMs, remaining))]
    if (phase === 'workflow') signals.push(this.stopSignal.signal)
    const pending = run(AbortSignal.any(signals))
    this.inflight.add(pending)
    try { return await pending } finally { this.inflight.delete(pending) }
  }

  /**
   * Stop barrier: refuse new workflow requests, abort the ones in flight and wait until every one has settled. An aborted
   * request may still have executed on the server; its fixture is read again during reconciliation, never assumed absent.
   */
  async stopWorkflow() {
    this.phase = 'cleanup'
    this.stopSignal.abort()
    await Promise.allSettled([...this.inflight])
    for (const intent of this.intents) if (intent.state === 'pending') intent.state = 'unresolved'
    for (const edges of this.attachments.values()) for (const [policy, state] of edges) if (state !== 'attached') edges.set(policy, 'indeterminate')
    this.cleanupDeadline = Date.now() + cleanupBudgetMs
  }
}

type HelperResult = { status: number; body: unknown }
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'

/** Declared normal operations for fixture setup, race and verification; targets must be registered with the right kind. */
const helperRoutes: readonly { method: Method; pattern: RegExp; target?: 'policy' | 'identity' | 'access-key' }[] = [
  { method: 'POST', pattern: /^\/admin\/ui\/policies$/ },
  { method: 'POST', pattern: /^\/admin\/credentials$/ },
  { method: 'GET', pattern: /^\/admin\/ui\/policies\?limit=100$/ },
  { method: 'GET', pattern: /^\/admin\/ui\/identity-pages\?limit=100$/ },
  { method: 'GET', pattern: /^\/admin\/ui\/policies\/([0-9a-f-]{36})$/, target: 'policy' },
  { method: 'DELETE', pattern: /^\/admin\/ui\/policies\/([0-9a-f-]{36})$/, target: 'policy' },
  { method: 'GET', pattern: /^\/admin\/ui\/identities\/([0-9a-f-]{36})$/, target: 'identity' },
  { method: 'GET', pattern: /^\/admin\/ui\/identities\/([0-9a-f-]{36})\/deletion-review$/, target: 'identity' },
  { method: 'DELETE', pattern: /^\/admin\/ui\/identities\/([0-9a-f-]{36})$/, target: 'identity' },
  { method: 'PUT', pattern: /^\/admin\/credentials\/(AKIA[A-Z0-9]{16})$/, target: 'access-key' },
  { method: 'POST', pattern: /^\/admin\/credentials\/(AKIA[A-Z0-9]{16})\/policies$/, target: 'access-key' },
]

/** Normal declared operations. Never logs; returns parsed JSON only. Bearer admin key: no CSRF token is needed. */
async function helper(ledger: Ledger, method: Method, path: string, body?: unknown, phase: 'workflow' | 'cleanup' = 'workflow'): Promise<HelperResult> {
  const rule = helperRoutes.find(candidate => candidate.method === method && candidate.pattern.test(path))
  check(rule !== undefined, 'helper-operation-not-allowlisted')
  const target = rule.pattern.exec(path)?.[1]
  if (rule.target !== undefined) check(target !== undefined && (rule.target === 'access-key' ? ledger.ownsKey(target) : ledger.ownsId(target, rule.target)), 'helper-target-not-owned')
  return ledger.track(phase, async signal => {
    const response = await fetch(`${controlOrigin}${path}`, {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
    const text = await response.text()
    let parsed: unknown = null
    try { parsed = text ? JSON.parse(text) : null } catch { parsed = null }
    return { status: response.status, body: parsed }
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Browser write gate. Every non-GET request the page makes is held at the route and checked against an explicit grant
// (method, path built from a ledger UUID of the expected kind, and for creates the declared body) BEFORE it is sent.
// Anything else is aborted and fails the step. Requests are continued unmodified; responses are never gated.
// ---------------------------------------------------------------------------------------------------------------

type Grant = { method: 'POST' | 'DELETE'; path: string; body?: (value: unknown) => boolean }
/** Non-mutating POSTs the UI needs: session login and policy draft validation. */
const readOnlyPosts = new Set(['/admin/session/login', '/admin/ui/policies/validate'])

async function installWriteGate(page: Page) {
  const state = { grants: [] as Grant[], violations: 0, stopped: false }
  await page.route(() => true, async route => {
    const request = route.request()
    if (state.stopped) return route.abort('blockedbyclient')
    const method = request.method()
    if (method === 'GET' || method === 'HEAD') return route.continue()
    const url = new URL(request.url())
    const path = url.origin === browserOrigin ? url.pathname : ''
    if (method === 'POST' && readOnlyPosts.has(path)) return route.continue()
    let body: unknown = null
    try { body = request.postDataJSON() } catch { body = null }
    const granted = state.grants.some(grant => grant.method === method && grant.path === path && url.search === '' && (grant.body === undefined || grant.body(body)))
    if (!granted) {
      state.violations += 1
      return route.abort('blockedbyclient')
    }
    return route.continue()
  })
  return state
}

// ---------------------------------------------------------------------------------------------------------------
// Browser request ledger: method, path and start time of every same-origin API request the page makes.
// ---------------------------------------------------------------------------------------------------------------

type Entry = { seq: number; at: number; method: string; path: string; search: string; request: Request }

function recordRequests(page: Page) {
  const entries: Entry[] = []
  page.on('request', request => {
    if (!['fetch', 'xhr'].includes(request.resourceType())) return
    const url = new URL(request.url())
    if (url.origin !== browserOrigin || !url.pathname.startsWith('/admin/') || url.pathname.startsWith('/admin/ui/assets')) return
    entries.push({ seq: entries.length, at: Date.now(), method: request.method(), path: url.pathname, search: url.search, request })
  })
  return entries
}

const policyPath = (id: string) => `/admin/ui/policies/${id}`
const identityPath = (id: string) => `/admin/ui/identities/${id}`
const reviewPath = (id: string) => `/admin/ui/identities/${id}/deletion-review`

/** Compares the delete body token with the token of the latest preceding read. Only the boolean leaves this function. */
async function tokenMatches(entries: readonly Entry[], deleteEntry: Entry, readPath: string) {
  const read = entries.filter(entry => entry.seq < deleteEntry.seq && entry.method === 'GET' && entry.path === readPath).at(-1)
  if (!read) return false
  const response = await read.request.response()
  if (!response || response.status() !== 200) return false
  const issued = (await response.json() as { impact_token?: unknown }).impact_token
  const sent = (deleteEntry.request.postDataJSON() as { expected_impact_token?: unknown } | null)?.expected_impact_token
  return typeof issued === 'string' && /^[0-9a-fA-F]{64}$/.test(issued) && sent === issued
}

/** The identity confirmation description (src/features/identities/identity-review.ts) for untruncated reviews. */
const stsReviewDescription = (when: string) => `Deletes each selected identity through the reviewed audited operation. Completed deletions are not rolled back if a later item fails. Counts come from the review${when}. Active STS sessions are those unexpired at review time; they are not part of the freshness check, and sessions issued after review are also removed.`

/** After a run, focus must be on the result region or on a still-enabled "Delete selected (N)" trigger; nothing else counts. */
function focusOnResultOrEnabledTrigger(page: Page) {
  return page.evaluate(() => {
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || active === document.body) return false
    if (active.getAttribute('role') === 'status' && /\bdeleted\b/.test(active.textContent ?? '')) return true
    return active instanceof HTMLButtonElement && !active.disabled && /^Delete selected \(\d+\)$/.test(active.textContent?.trim() ?? '')
  })
}

async function statusOf(entry: Entry) { return (await entry.request.response())?.status() ?? 0 }

// ---------------------------------------------------------------------------------------------------------------

async function login(page: Page) {
  await page.goto('/admin/ui/login')
  await page.getByLabel('Admin API key').fill(adminKey)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
}

async function policyPage1(ledger: Ledger) {
  const read = await helper(ledger, 'GET', `/admin/ui/policies?limit=${pageLimit}`)
  check(read.status === 200, 'policy-page-read')
  return read.body as PolicyPage
}

async function identityPage1(ledger: Ledger) {
  const read = await helper(ledger, 'GET', `/admin/ui/identity-pages?limit=${pageLimit}`)
  check(read.status === 200, 'identity-page-read')
  return read.body as IdentityPage
}

const isPolicyCandidate = (policy: PolicyPage['items'][number]) => policy.deletable && policy.credential_attachment_count === 0 && policy.role_attachment_count === 0
const isIdentityCandidate = (identity: Identity) => identity.access_mode === 'virtual' && identity.virtual_bucket_count === 0

async function createPolicyFixture(ledger: Ledger, alias: string, name: string) {
  ledger.intend('policy', alias, name)
  const created = await helper(ledger, 'POST', '/admin/ui/policies', { name, description: 'UI cleanup smoke fixture', document: JSON.parse(allowDocument) })
  check(created.status === 201, `fixture-policy-create-${alias}`)
  const detail = created.body as PolicyDetail
  return ledger.register('policy', alias, detail.policy?.id, detail.policy?.name, detail.policy?.name)
}

async function createIdentityFixture(ledger: Ledger, alias: string, azureAccount: string) {
  ledger.intend('identity', alias, azureAccount)
  // Minimal metadata-only virtual identity: managed identity, no Azure key, and no S3 access key (the server generates it).
  const created = await helper(ledger, 'POST', '/admin/credentials', { azure_account: azureAccount, use_managed_identity: true, access_mode: 'virtual' })
  check(created.status === 201, `fixture-identity-create-${alias}`)
  // The one-time secret in this response is never read or kept; only the stable id and access key are registered.
  const body = created.body as { credential_id?: unknown; s3_access_key?: unknown; azure_account?: unknown }
  return ledger.register('identity', alias, body.credential_id, body.s3_access_key, body.azure_account)
}

async function policyGone(ledger: Ledger, id: string, phase: 'workflow' | 'cleanup' = 'workflow') { return (await helper(ledger, 'GET', policyPath(id), undefined, phase)).status === 404 }
async function identityGone(ledger: Ledger, id: string, phase: 'workflow' | 'cleanup' = 'workflow') { return (await helper(ledger, 'GET', identityPath(id), undefined, phase)).status === 404 }

/** Comparable, non-secret state of a sentinel fixture. */
async function sentinelState(ledger: Ledger, fixture: Fixture) {
  if (fixture.kind === 'policy') {
    const read = await helper(ledger, 'GET', policyPath(fixture.id))
    check(read.status === 200, `sentinel-read-${fixture.alias}`)
    const { policy } = read.body as PolicyDetail
    return JSON.stringify([policy.id, policy.revision, policy.updated_at, policy.credential_attachment_count, policy.role_attachment_count])
  }
  const read = await helper(ledger, 'GET', identityPath(fixture.id))
  check(read.status === 200, `sentinel-read-${fixture.alias}`)
  const identity = read.body as Identity
  return JSON.stringify([identity.credential_id, identity.enabled, identity.virtual_bucket_count, identity.policy_attachment_count, identity.access_mode])
}

/** Policy attachments this run may have created for an identity: [confirmed, confirmed + outcome unknown]. */
function expectedAttachments(ledger: Ledger, alias: string) {
  const edges = [...(ledger.attachments.get(alias)?.values() ?? [])]
  return [edges.filter(state => state === 'attached').length, edges.length] as const
}

/**
 * Removes every registered fixture through normal reviewed deletes (identities first), then proves absence. Before each
 * delete the returned object must be exactly the registered fixture with only known run-owned dependencies; any other
 * state stops that fixture (it is reported, never removed on the strength of a fresh review). Bounded by the cleanup budget.
 */
async function reconcileLedger(ledger: Ledger) {
  const leftovers = new Set(ledger.unresolved().map(alias => `${alias}:unresolved`))
  const blocked = new Set<string>()
  for (const fixture of ledger.fixtures.filter(item => item.kind === 'identity')) {
    try {
      const projection = await helper(ledger, 'GET', identityPath(fixture.id), undefined, 'cleanup')
      if (projection.status === 404) continue
      const seen = projection.body as Identity | null
      if (projection.status !== 200 || seen?.credential_id !== fixture.id || seen.s3_access_key !== fixture.name || seen.access_mode !== 'virtual' || seen.virtual_bucket_count !== 0) { blocked.add(fixture.alias); continue }
      const review = await helper(ledger, 'GET', reviewPath(fixture.id), undefined, 'cleanup')
      if (review.status === 404) continue
      const read = review.body as IdentityReview | null
      const [minimum, maximum] = expectedAttachments(ledger, fixture.alias)
      const known = review.status === 200 && read !== null && read.credential_id === fixture.id && read.deletable && !read.truncated
        && read.virtual_bucket_count === 0 && read.scoped_bucket_policy_count === 0 && read.blocking_role_count === 0 && read.active_sts_session_count === 0
        && read.policy_attachment_count >= minimum && read.policy_attachment_count <= maximum
      if (!known) { blocked.add(fixture.alias); continue }
      const removed = await helper(ledger, 'DELETE', identityPath(fixture.id), { expected_impact_token: read.impact_token }, 'cleanup')
      if (![204, 404].includes(removed.status)) blocked.add(fixture.alias)
    } catch { blocked.add(fixture.alias) }
  }
  for (const fixture of ledger.fixtures.filter(item => item.kind === 'policy')) {
    try {
      const detail = await helper(ledger, 'GET', policyPath(fixture.id), undefined, 'cleanup')
      if (detail.status === 404) continue
      const read = detail.body as PolicyDetail | null
      const known = detail.status === 200 && read !== null && read.policy.id === fixture.id && read.policy.name === fixture.name && read.policy.deletable
        && read.policy.credential_attachment_count === 0 && read.policy.role_attachment_count === 0
      if (!known) { blocked.add(fixture.alias); continue }
      const removed = await helper(ledger, 'DELETE', policyPath(fixture.id), { expected_impact_token: read.impact_token }, 'cleanup')
      if (![200, 404].includes(removed.status)) blocked.add(fixture.alias)
    } catch { blocked.add(fixture.alias) }
  }
  for (const fixture of ledger.fixtures) {
    try {
      if (!(fixture.kind === 'policy' ? await policyGone(ledger, fixture.id, 'cleanup') : await identityGone(ledger, fixture.id, 'cleanup'))) blocked.add(fixture.alias)
    } catch { blocked.add(fixture.alias) }
  }
  ledger.phase = 'closed'
  return [...leftovers, ...blocked]
}

// ---------------------------------------------------------------------------------------------------------------

test.beforeAll(() => {
  requireProfile()
  const providedAdminKey = process.env.UI_E2E_ADMIN_KEY
  if (process.env.UI_E2E_BASE_URL) check(process.env.UI_E2E_REMOTE_MUTATION_ALLOWED === '1', 'remote-mutation-opt-in')
  else check(process.env.UI_E2E_DISPOSABLE === '1', 'disposable-opt-in')
  check(typeof providedAdminKey === 'string' && providedAdminKey.length > 0, 'admin-key-injection')
  adminKey = providedAdminKey
})

test.afterAll(() => { adminKey = '' })

function requireProfile() {
  check(process.env.UI_E2E_LIVE_PROFILE === 'cleanup-smoke', 'profile-selection')
  check(process.env.UI_E2E_BACKEND_COORDINATED === undefined, 'profile-contradiction')
}

for (const [viewport, device] of [['desktop', devices['Desktop Chrome']], ['mobile', devices['Pixel 7']]] as const) {
  test.describe(viewport, () => {
    test.use({ viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.hasTouch, deviceScaleFactor: device.deviceScaleFactor, userAgent: device.userAgent })

    test('UICLEANUP-LIVE policy and identity cleanup, create and single delete on run-owned fixtures', async ({ page }) => {
      test.setTimeout(testTimeoutMs)
      const ledger = new Ledger(viewport)
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8)
      const tag = viewport === 'desktop' ? 'd' : 'm'
      const policyName = (n: number) => `UiCleanup${suffix}${tag}${n}`
      const account = (n: number) => `uicln${suffix}${tag}${n}`
      const entries = recordRequests(page)
      const gate = await installWriteGate(page)
      /** Grants exactly these writes (built from ledger UUIDs of the stated kind) for the duration of one action. */
      const granted = async <T>(grants: Grant[], action: () => Promise<T>) => {
        gate.grants = grants
        try { return await action() } finally { gate.grants = [] }
      }
      const deleteGrant = (kind: Kind, alias: string, route: 'reviewed' | 'legacy' = 'reviewed'): Grant => {
        const fixture = ledger.get(alias)
        check(fixture.kind === kind && (route === 'reviewed' || kind === 'identity'), `grant-${alias}`)
        const path = route === 'legacy' ? `/admin/credentials/${fixture.name}` : kind === 'policy' ? policyPath(fixture.id) : identityPath(fixture.id)
        return { method: 'DELETE', path, body: route === 'legacy' ? undefined : value => typeof (value as { expected_impact_token?: unknown } | null)?.expected_impact_token === 'string' }
      }
      const sentinelsBefore = new Map<string, string>()
      let stage = 'PRE-isolation'
      let workflowFailure: Error | null = null

      const step = async (id: StepId, body: () => Promise<void>) => {
        stage = id
        await test.step(id, async () => {
          try { await body() } catch (error) { if (error instanceof StageFailure) throw error; fail(id) }
          check(gate.violations === 0, `${id}-browser-write-outside-grant`)
        })
        marker(viewport, id)
      }
      const since = (seq: number) => entries.filter(entry => entry.seq >= seq)
      const isPolicyItem = (path: string) => /^\/admin\/ui\/policies\/[0-9a-f-]{36}$/.test(path)
      const runRequests = (seq: number) => since(seq).filter(entry => /^\/admin\/(ui\/(policies|identities)\/[0-9a-f-]{36}|credentials\/)/.test(entry.path) || entry.method !== 'GET')

      const workflow = async () => {
        // ---- Isolation precondition: no mutation happens unless page 1 has no foreign candidate and room for fixtures.
        await step('PRE-isolation', async () => {
          const policies = await policyPage1(ledger)
          const identities = await identityPage1(ledger)
          check(policies.next_after_id === null && policies.items.length + 7 <= pageLimit, 'PRE-isolation-policy-page')
          check(identities.next_after_id === null && identities.items.length + 6 <= pageLimit, 'PRE-isolation-identity-page')
          check(!policies.items.some(isPolicyCandidate), 'PRE-isolation-foreign-policy-candidate')
          check(!identities.items.some(isIdentityCandidate), 'PRE-isolation-foreign-identity-candidate')
          for (const id of [...policies.items.map(policy => policy.id), ...identities.items.map(identity => identity.credential_id)]) ledger.preexisting.add(id)
          // Helper fixtures: P2..P7 policies, I2..I6 identities. P1 and I1 are created through the visible UI below.
          for (const n of [2, 3, 4, 5, 6, 7]) await createPolicyFixture(ledger, `P${n}`, policyName(n))
          for (const n of [2, 3, 4, 5, 6]) await createIdentityFixture(ledger, `I${n}`, account(n))
          sentinelsBefore.set('P5', await sentinelState(ledger, ledger.get('P5')))
          sentinelsBefore.set('I5', await sentinelState(ledger, ledger.get('I5')))
        })

        await login(page)

        // ================================ Policies ================================
        await step('A14-policy-create', async () => {
          await page.goto('/admin/ui/policies')
          await page.getByRole('button', { name: 'Create policy' }).click()
          const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog'))
          await dialog.getByLabel('Policy name').fill(policyName(1))
          await dialog.getByLabel('Description').fill('UI cleanup smoke fixture')
          await dialog.getByLabel('Policy document').fill(allowDocument)
          await dialog.getByRole('button', { name: 'Review change' }).click()
          ledger.intend('policy', 'P1', policyName(1))
          const [created] = await granted([{ method: 'POST', path: '/admin/ui/policies', body: value => (value as { name?: unknown } | null)?.name === policyName(1) }], () => Promise.all([
            page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/admin/ui/policies'),
            dialog.getByRole('button', { name: 'Confirm change' }).click(),
          ]))
          check(created.status() === 201, 'A14-policy-create-status')
          const detail = await created.json() as PolicyDetail
          ledger.register('policy', 'P1', detail.policy?.id, detail.policy?.name, detail.policy?.name)
          await expect(page.getByRole('region', { name: 'Managed policy detail' })).toContainText(policyName(1))
          await page.getByRole('button', { name: 'Close dialog' }).click()
        })

        const owned = (names: readonly string[]) => names.every(name => ledger.ownsName(name))
        const policyBox = (n: number) => page.getByRole('checkbox', { name: `Select ${policyName(n)} for cleanup` })

        await step('A1-policy-page-scope', async () => {
          const read = await policyPage1(ledger)
          check(read.next_after_id === null, 'A1-policy-single-page')
          const candidates = read.items.filter(isPolicyCandidate).map(policy => policy.name)
          check(candidates.length === 7 && owned(candidates), 'A1-policy-candidates-owned')
          await page.goto('/admin/ui/policies')
          await expect(page.getByText(`7 unattached of ${read.items.length} policies on this page`)).toBeVisible()
          const identities = read.items.filter(policy => policy.credential_attachment_count > 0).length
          const roles = read.items.filter(policy => policy.role_attachment_count > 0).length
          const builtIn = read.items.filter(policy => policy.built_in).length
          await expect(page.getByText(`attached to identities: ${identities}, attached to roles: ${roles}, built in: ${builtIn}`)).toBeVisible()
          await expect(page.getByText('Up to 20 per run', { exact: true })).toBeVisible()
          await expect(page.getByText('Other pages may contain more unattached policies')).toHaveCount(0)
          // Every selectable row is a run-owned fixture, so the bulk selector cannot select a foreign candidate.
          const labels = await page.getByRole('checkbox', { name: /^Select .+ for cleanup$/ }).evaluateAll(boxes => boxes.map(box => box.getAttribute('aria-label') ?? ''))
          const names = labels.map(label => label.replace(/^Select /, '').replace(/ for cleanup$/, ''))
          check(names.length === 7 && owned(names) && names.join() === candidates.join(), 'A1-policy-bulk-scope-owned')
          await page.getByRole('button', { name: 'Select unattached on this page' }).click()
          await expect(page.getByRole('button', { name: 'Delete selected (7)' })).toBeVisible()
          await policyBox(1).uncheck()
          await policyBox(5).uncheck()
          await expect(page.getByRole('button', { name: 'Delete selected (5)' })).toBeVisible()
          await expect(policyBox(5)).not.toBeChecked()
        })

        const policyTrigger = (n: number) => page.getByRole('button', { name: `Delete selected (${n})` })

        await step('A2-policy-cancel', async () => {
          const mark = entries.length
          await policyTrigger(5).click()
          const dialog = page.getByRole('alertdialog', { name: 'Delete unattached policies' })
          await expect(dialog.getByRole('listitem')).toHaveCount(5)
          await dialog.getByRole('button', { name: 'Cancel' }).click()
          await expect(dialog).toHaveCount(0)
          await expect(policyTrigger(5)).toBeFocused()
          check(runRequests(mark).length === 0, 'A2-policy-cancel-request-free')
        })

        await step('A2-policy-refresh', async () => {
          await page.getByRole('button', { name: 'Refresh' }).click()
          await expect(policyTrigger(5)).toBeVisible()
          // An owned selected policy disappears through an ordinary delete; the next refresh drops it from N.
          const p7 = ledger.get('P7')
          const detail = await helper(ledger, 'GET', policyPath(p7.id))
          check(detail.status === 200, 'A2-policy-refresh-read')
          const removed = await helper(ledger, 'DELETE', policyPath(p7.id), { expected_impact_token: (detail.body as PolicyDetail).impact_token })
          check(removed.status === 200, 'A2-policy-refresh-remove')
          await page.getByRole('button', { name: 'Refresh' }).click()
          await expect(policyTrigger(4)).toBeVisible()
          await expect(policyBox(7)).toHaveCount(0)
        })

        // Confirmed set: P2, P3, P4, P6 in page order. P2 is attached and P6 removed while the confirmation is open.
        let policyRunStart = 0
        let confirmedPolicies: string[] = []
        const policyRun = async () => {
          await policyTrigger(4).click()
          const dialog = page.getByRole('alertdialog', { name: 'Delete unattached policies' })
          const lines = await dialog.getByRole('listitem').allTextContents()
          confirmedPolicies = lines.map(line => line.replace(/: 0 identity attachments, 0 role attachments$/, ''))
          check(confirmedPolicies.length === 4 && owned(confirmedPolicies) && [2, 3, 4, 6].every(n => confirmedPolicies.includes(policyName(n))), 'A3-policy-confirmed-set')
          // Legacy attach (201, or 200 when already attached); the result is observed only through the attachment counts.
          ledger.attachments.set('I2', new Map([['P2', 'indeterminate']]))
          const attach = await helper(ledger, 'POST', `/admin/credentials/${ledger.get('I2').name}/policies`, { policy_name: ledger.get('P2').name })
          check([200, 201].includes(attach.status), 'A4-policy-race-attach')
          ledger.attachments.set('I2', new Map([['P2', 'attached']]))
          const p6 = ledger.get('P6')
          const detail = await helper(ledger, 'GET', policyPath(p6.id))
          check(detail.status === 200, 'A8-policy-race-read')
          const removed = await helper(ledger, 'DELETE', policyPath(p6.id), { expected_impact_token: (detail.body as PolicyDetail).impact_token })
          check(removed.status === 200, 'A8-policy-race-remove')
          policyRunStart = entries.length
          const started = Date.now()
          // The run may delete only the confirmed run-owned policies; anything else is aborted before it is sent.
          await granted([2, 3, 4, 6].map(n => deleteGrant('policy', `P${n}`)), async () => {
            await dialog.getByRole('button', { name: 'Delete 4 policies' }).click()
            await expect(page.getByRole('status').filter({ hasText: 'deleted' })).toContainText('2 deleted, 1 failed, 0 need verification, 1 already deleted.')
          })
          const result = page.getByRole('status').filter({ hasText: 'deleted' })
          await expect(result).toContainText('2 deleted, 1 failed, 0 need verification, 1 already deleted.')
          await expect(result.getByRole('listitem')).toHaveText([`${policyName(2)}: no longer an unattached cleanup candidate`])
          await expect(dialog).toHaveCount(0)
          return Date.now() - started
        }
        let policyRunMs = 0
        let policyRunRequests = 0
        await step('A4-policy-recheck-refusal', async () => {
          policyRunMs = await policyRun()
          const p2 = ledger.get('P2')
          const p2Requests = since(policyRunStart).filter(entry => entry.path === policyPath(p2.id))
          check(p2Requests.length === 1 && p2Requests[0].method === 'GET', 'A4-policy-no-delete')
          const read = await helper(ledger, 'GET', policyPath(p2.id))
          check(read.status === 200 && (read.body as PolicyDetail).policy.credential_attachment_count === 1, 'A4-policy-still-present')
        })

        await step('A8-policy-already-gone', async () => {
          const p6 = ledger.get('P6')
          const p6Requests = since(policyRunStart).filter(entry => entry.path === policyPath(p6.id))
          check(p6Requests.length === 1 && p6Requests[0].method === 'GET' && await statusOf(p6Requests[0]) === 404, 'A8-policy-no-delete')
        })

        await step('A3-policy-reviewed-delete', async () => {
          const ids = new Map(confirmedPolicies.map(name => [name, ledger.fixtures.find(fixture => fixture.name === name)?.id ?? '']))
          const run = since(policyRunStart).filter(entry => isPolicyItem(entry.path))
          // Sequential, confirmed order: one authoritative read each, a reviewed delete only for still-unattached policies.
          const expected = confirmedPolicies.flatMap(name => {
            const path = policyPath(ids.get(name) ?? '')
            return name === policyName(3) || name === policyName(4) ? [`GET ${path}`, `DELETE ${path}`] : [`GET ${path}`]
          })
          check(run.map(entry => `${entry.method} ${entry.path}`).join() === expected.join(), 'A3-policy-request-order')
          check(run.length === 6, 'A3-policy-request-budget')
          policyRunRequests = run.length
          for (const entry of run.filter(item => item.method === 'DELETE')) {
            check(await statusOf(entry) === 200, 'A3-policy-delete-status')
            check(await tokenMatches(entries, entry, entry.path), 'A3-policy-token-equality')
          }
          check(!since(policyRunStart).some(entry => [1, 5, 7].some(n => entry.path.includes(ledger.get(`P${n}`).id))), 'A3-policy-unselected-untouched')
          check(!since(policyRunStart).some(entry => entry.path === '/admin/ui/policies' && /after_id/.test(entry.search)), 'A3-policy-no-page-walk')
          check(await policyGone(ledger, ledger.get('P3').id) && await policyGone(ledger, ledger.get('P4').id), 'A3-policy-absent')
        })

        await step('A9-policy-result-focus', async () => {
          await expect.poll(() => focusOnResultOrEnabledTrigger(page)).toBe(true)
          // The failed policy is no longer a candidate, so nothing stays selected and nothing restarts by itself.
          const settled = entries.length
          await page.waitForTimeout(1_000)
          check(!since(settled).some(entry => entry.method === 'DELETE'), 'A9-policy-no-automatic-retry')
        })

        await step('A14-policy-single-delete', async () => {
          const p1 = ledger.get('P1')
          const review = async () => {
            await page.getByRole('button', { name: 'Delete policy' }).click()
            await page.getByRole('dialog', { name: `Delete ${p1.name}` }).getByRole('button', { name: 'Review change' }).click()
            return page.getByRole('alertdialog', { name: `Delete ${p1.name}` })
          }
          await page.getByRole('button', { name: `View ${p1.name}` }).click()
          let dialog = await review()
          const mark = entries.length
          await dialog.getByRole('button', { name: 'Cancel' }).click()
          await expect(dialog).toHaveCount(0)
          // Cancel returns to the review form; its Cancel returns to the policy detail. Nothing is deleted.
          await page.getByRole('dialog', { name: `Delete ${p1.name}` }).getByRole('button', { name: 'Cancel' }).click()
          check(!since(mark).some(entry => entry.method === 'DELETE'), 'A14-policy-single-delete-cancel')
          dialog = await review()
          const [removed] = await granted([deleteGrant('policy', 'P1')], () => Promise.all([
            page.waitForResponse(response => response.request().method() === 'DELETE' && new URL(response.url()).pathname === policyPath(p1.id)),
            dialog.getByRole('button', { name: `Delete ${p1.name}` }).click(),
          ]))
          check(removed.status() === 200, 'A14-policy-single-delete-status')
          check(await policyGone(ledger, p1.id), 'A14-policy-single-delete-absent')
          check(await sentinelState(ledger, ledger.get('P5')) === sentinelsBefore.get('P5'), 'A14-policy-unrelated-survives')
        })

        // ================================ Identities ================================
        const identityBox = (alias: string) => page.getByRole('checkbox', { name: `Select ${ledger.get(alias).name} for cleanup` })
        const identityTrigger = (n: number) => page.getByRole('button', { name: `Delete selected (${n})` })

        await step('A14-identity-create', async () => {
          await page.goto('/admin/ui/credentials')
          await page.getByRole('button', { name: 'Create identity', exact: true }).click()
          const dialog = page.getByRole('dialog', { name: 'Create S3 identity' })
          await dialog.getByLabel('Azure account').fill(account(1))
          await dialog.getByLabel('Mode', { exact: true }).selectOption('virtual')
          ledger.intend('identity', 'I1', account(1))
          // The UI must send a managed-identity virtual identity for exactly this account and never choose an access key.
          const createGrant: Grant = { method: 'POST', path: '/admin/credentials', body: value => {
            const sent = value as { azure_account?: unknown; access_mode?: unknown; use_managed_identity?: unknown; s3_access_key?: unknown; azure_key?: unknown } | null
            return sent?.azure_account === account(1) && sent.access_mode === 'virtual' && sent.use_managed_identity !== false && !sent.s3_access_key && !sent.azure_key
          } }
          const [created] = await granted([createGrant], () => Promise.all([
            page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/admin/credentials'),
            dialog.getByRole('button', { name: 'Create identity', exact: true }).click(),
          ]))
          check(created.status() === 201, 'A14-identity-create-status')
          // Only the stable id and access key are kept; the one-time secret is acknowledged and dismissed unread.
          const body = await created.json() as { credential_id?: unknown; s3_access_key?: unknown; azure_account?: unknown }
          ledger.register('identity', 'I1', body.credential_id, body.s3_access_key, body.azure_account)
          const oneTime = page.getByRole('dialog', { name: 'One-time S3 credentials' }).or(page.getByRole('alertdialog', { name: 'One-time S3 credentials' }))
          await expect(oneTime).toBeVisible()
          await page.getByRole('button', { name: /stored (this|these) securely/i }).click()
          await expect(oneTime).toHaveCount(0)
          await expect(page.getByRole('button', { name: `Edit ${ledger.get('I1').name}`, exact: true })).toBeVisible()
        })

        await step('A1-identity-page-scope', async () => {
          const read = await identityPage1(ledger)
          check(read.next_after_id === null, 'A1-identity-single-page')
          const candidates = read.items.filter(isIdentityCandidate).map(identity => identity.s3_access_key)
          check(candidates.length === 6 && owned(candidates), 'A1-identity-candidates-owned')
          await page.getByRole('button', { name: 'Refresh' }).click()
          await expect(page.getByText(`6 cleanup candidates of ${read.items.length} identities on this page`)).toBeVisible()
          await expect(page.getByText('Up to 20 per run', { exact: true })).toBeVisible()
          await expect(page.getByText('Other pages may contain more cleanup candidates')).toHaveCount(0)
          const labels = await page.getByRole('checkbox', { name: /^Select .+ for cleanup$/ }).evaluateAll(boxes => boxes.map(box => box.getAttribute('aria-label') ?? ''))
          const keys = labels.map(label => label.replace(/^Select /, '').replace(/ for cleanup$/, ''))
          check(keys.length === 6 && owned(keys), 'A1-identity-bulk-scope-owned')
          await page.getByRole('button', { name: 'Select listed candidates on this page' }).click()
          await expect(identityTrigger(6)).toBeVisible()
          await identityBox('I1').uncheck()
          await identityBox('I5').uncheck()
          await expect(identityTrigger(4)).toBeVisible()
        })

        await step('A2-identity-view-transition', async () => {
          await page.locator('.identity-view-filter select').selectOption('direct')
          await expect(page.getByText('Up to 20 per run', { exact: true })).toHaveCount(0)
          await page.locator('.identity-view-filter select').selectOption('all')
          await expect(identityTrigger(0)).toBeVisible()
          for (const alias of ['I2', 'I3', 'I4', 'I6']) await identityBox(alias).check()
          await expect(identityTrigger(4)).toBeVisible()
        })

        const identityDialog = page.getByRole('alertdialog', { name: 'Delete obsolete identities' })

        await step('A2-identity-cancel', async () => {
          const mark = entries.length
          await identityTrigger(4).click()
          await expect(identityDialog.getByRole('button', { name: 'Delete 4 identities' })).toBeEnabled()
          const opened = entries.length
          await identityDialog.getByRole('button', { name: 'Cancel' }).click()
          await expect(identityDialog).toHaveCount(0)
          await expect(identityTrigger(4)).toBeFocused()
          const opening = since(mark).filter(entry => entry.method !== 'GET' || entry.path.startsWith('/admin/ui/identities/') || entry.path.startsWith('/admin/credentials'))
          check(opening.length === 4 && opening.every(entry => entry.method === 'GET' && entry.path.endsWith('/deletion-review')), 'A2-identity-open-reads-reviews-only')
          check(runRequests(opened).length === 0, 'A2-identity-cancel-request-free')
        })

        let identityRunStart = 0
        let identityOpen = 0
        let identityRunMs = 0
        let maxReviewBytes = 0
        await step('A8-identity-already-gone', async () => {
          // I6 is removed by an ordinary reviewed delete before the confirmation reads its review.
          const i6 = ledger.get('I6')
          const review = await helper(ledger, 'GET', reviewPath(i6.id))
          check(review.status === 200, 'A8-identity-race-review')
          const removed = await helper(ledger, 'DELETE', identityPath(i6.id), { expected_impact_token: (review.body as IdentityReview).impact_token })
          check(removed.status === 204, 'A8-identity-race-remove')
          identityOpen = entries.length
          await identityTrigger(4).click()
          await expect(identityDialog.getByRole('button', { name: 'Delete 3 identities' })).toBeEnabled()
          await expect(identityDialog.getByRole('listitem').filter({ hasText: i6.name })).toContainText('already deleted')
          const reviewRead = since(identityOpen).find(entry => entry.path === reviewPath(i6.id))
          check(reviewRead !== undefined && await statusOf(reviewRead) === 404, 'A8-identity-review-404')
        })

        await step('A5-identity-reviewed-delete', async () => {
          // One review per selected identity, all five counts, the review time, and the STS explanation.
          const reviews = since(identityOpen).filter(entry => entry.path.endsWith('/deletion-review'))
          check(reviews.length === 4 && new Set(reviews.map(entry => entry.path)).size === 4, 'A5-identity-one-review-each')
          for (const entry of reviews) {
            const response = await entry.request.response()
            if (response?.status() === 200) maxReviewBytes = Math.max(maxReviewBytes, (await response.body()).length)
          }
          check(maxReviewBytes > 0 && maxReviewBytes <= reviewPayloadBudget, 'A5-identity-review-payload-budget')
          await expect(identityDialog.getByRole('listitem').filter({ hasText: ledger.get('I2').name })).toContainText('0 mappings, 1 policy attachments, 0 scoped bucket policies, 0 active STS sessions, 0 blocking IAM roles')
          // The full freshness and STS description, with the review time(s) the successful reviews actually returned.
          const times: string[] = []
          for (const entry of reviews) {
            const response = await entry.request.response()
            if (response?.status() !== 200) continue
            const read = await response.json() as IdentityReview
            check(!read.truncated, 'A5-identity-review-untruncated')
            times.push(read.evaluated_at)
          }
          times.sort()
          check(times.length === 3, 'A5-identity-review-times')
          const when = times[0] === times[times.length - 1] ? ` at ${times[0]}` : ` between ${times[0]} and ${times[times.length - 1]}`
          await expect(identityDialog.getByText(stsReviewDescription(when), { exact: true })).toBeVisible()
          // The frozen confirmation lists only run-owned identities, re-checked right before confirming.
          const listed = await identityDialog.locator('li code').allTextContents()
          check(listed.length === 4 && owned(listed) && ['I2', 'I3', 'I4', 'I6'].every(alias => listed.includes(ledger.get(alias).name)), 'A5-identity-confirmed-set')
          // I4 changes through an ordinary update while the confirmation is open (A6).
          const update = await helper(ledger, 'PUT', `/admin/credentials/${ledger.get('I4').name}`, { enabled: false })
          check(update.status === 200, 'A6-identity-race-update')
          identityRunStart = entries.length
          const started = Date.now()
          const result = page.getByRole('status').filter({ hasText: 'deleted' })
          await granted(['I2', 'I3', 'I4', 'I6'].map(alias => deleteGrant('identity', alias)), async () => {
            await identityDialog.getByRole('button', { name: 'Delete 3 identities' }).click()
            await expect(result).toContainText('3 deleted, 1 failed, 0 need verification.')
          })
          identityRunMs = Date.now() - started
          await expect(identityDialog).toHaveCount(0)
          const run = since(identityRunStart).filter(entry => entry.path.startsWith('/admin/ui/identities/') || entry.path.startsWith('/admin/credentials'))
          const expected = ['I2', 'I3', 'I4'].map(alias => `DELETE ${identityPath(ledger.get(alias).id)}`)
          check(run.map(entry => `${entry.method} ${entry.path}`).join() === expected.join(), 'A5-identity-request-order')
          check(await statusOf(run[0]) === 204 && await statusOf(run[1]) === 204, 'A5-identity-delete-status')
          for (const entry of run) check(await tokenMatches(entries, entry, `${entry.path}/deletion-review`), 'A5-identity-token-equality')
          check(await identityGone(ledger, ledger.get('I2').id) && await identityGone(ledger, ledger.get('I3').id), 'A5-identity-absent')
          const p2 = await helper(ledger, 'GET', policyPath(ledger.get('P2').id))
          check(p2.status === 200 && (p2.body as PolicyDetail).policy.credential_attachment_count === 0, 'A5-identity-attachment-removed')
        })

        await step('A6-identity-stale-review', async () => {
          const i4 = ledger.get('I4')
          const result = page.getByRole('status').filter({ hasText: 'deleted' })
          await expect(result).toContainText(`${i4.name}: changed since review, not deleted`)
          const conflict = since(identityRunStart).find(entry => entry.method === 'DELETE' && entry.path === identityPath(i4.id))
          check(conflict !== undefined && await statusOf(conflict) === 409, 'A6-identity-conflict-status')
          check(!await identityGone(ledger, i4.id), 'A6-identity-still-present')
          await expect(identityTrigger(1)).toBeVisible()
          await expect(identityBox('I4')).toBeChecked()
          const settled = entries.length
          await page.waitForTimeout(1_000)
          check(!since(settled).some(entry => entry.method === 'DELETE'), 'A6-identity-no-automatic-retry')
        })

        await step('A6-identity-explicit-retry', async () => {
          const i4 = ledger.get('I4')
          const mark = entries.length
          await identityTrigger(1).click()
          const listed = await identityDialog.locator('li code').allTextContents()
          check(listed.length === 1 && listed[0] === i4.name, 'A6-identity-retry-confirmed-set')
          await granted([deleteGrant('identity', 'I4')], async () => {
            await identityDialog.getByRole('button', { name: 'Delete 1 identities' }).click()
            await expect(page.getByRole('status').filter({ hasText: 'deleted' })).toContainText('1 deleted, 0 failed, 0 need verification.')
          })
          const retry = since(mark).filter(entry => entry.path.startsWith(identityPath(i4.id)))
          check(retry.map(entry => `${entry.method} ${entry.path}`).join() === [`GET ${reviewPath(i4.id)}`, `DELETE ${identityPath(i4.id)}`].join(), 'A6-identity-retry-fresh-review')
          check(await statusOf(retry[1]) === 204 && await tokenMatches(entries, retry[1], reviewPath(i4.id)), 'A6-identity-retry-delete')
          check(await identityGone(ledger, i4.id), 'A6-identity-retry-absent')
        })

        await step('A9-identity-result-focus', async () => {
          await expect.poll(() => focusOnResultOrEnabledTrigger(page)).toBe(true)
          // Bulk cleanup never used the legacy delete, a projection re-read or a dependency list.
          check(!since(identityOpen).some(entry => entry.path.startsWith('/admin/credentials/') || (entry.method === 'GET' && /\/admin\/ui\/identities\/[^/]+(\/policies)?$/.test(entry.path))), 'A9-identity-no-legacy-or-extra-reads')
        })

        await step('A14-identity-single-delete', async () => {
          const i1 = ledger.get('I1')
          await page.getByRole('button', { name: `Delete ${i1.name}`, exact: true }).click()
          let dialog = page.getByRole('alertdialog', { name: 'Delete identity' })
          const mark = entries.length
          await dialog.getByRole('button', { name: 'Cancel' }).click()
          await expect(dialog).toHaveCount(0)
          check(!since(mark).some(entry => entry.method === 'DELETE'), 'A14-identity-single-delete-cancel')
          await page.getByRole('button', { name: `Delete ${i1.name}`, exact: true }).click()
          dialog = page.getByRole('alertdialog', { name: 'Delete identity' })
          const [removed] = await granted([deleteGrant('identity', 'I1', 'legacy')], () => Promise.all([
            page.waitForResponse(response => response.request().method() === 'DELETE' && new URL(response.url()).pathname === `/admin/credentials/${i1.name}`),
            dialog.getByRole('button', { name: `Delete ${i1.name}`, exact: true }).click(),
          ]))
          check(removed.status() === 204, 'A14-identity-single-delete-status')
          check(await identityGone(ledger, i1.id), 'A14-identity-single-delete-absent')
        })

        await step('SENTINELS-unchanged', async () => {
          for (const alias of ['P5', 'I5']) check(await sentinelState(ledger, ledger.get(alias)) === sentinelsBefore.get(alias), `SENTINELS-${alias}`)
          check(!entries.some(entry => entry.method !== 'GET' && [ledger.get('P5').id, ledger.get('I5').id, ledger.get('I5').name].some(value => entry.path.includes(value))), 'SENTINELS-no-browser-write')
        })

        console.log(`UICLEANUP-METRIC run=${runId} viewport=${viewport} policy_run_requests=${policyRunRequests} policy_run_ms=${policyRunMs} identity_review_requests=4 identity_run_ms=${identityRunMs} max_review_bytes=${maxReviewBytes}`)
      }

      let deadline: NodeJS.Timeout | undefined
      try {
        const running = workflow()
        running.catch(() => {}) // a workflow still running after the deadline must not surface as an unhandled rejection
        await Promise.race([
          running,
          new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(new StageFailure(`Live cleanup smoke failed at ${stage} (deadline); diagnostics suppressed`)), workflowDeadlineMs) }),
        ])
      } catch (error) {
        workflowFailure = error instanceof StageFailure ? error : new Error(`Live cleanup smoke failed at ${stage}; diagnostics suppressed`)
      } finally {
        clearTimeout(deadline)
        // Stop barrier before reconciliation: the browser may start nothing more, new workflow helper requests are refused,
        // in-flight ones are aborted and awaited. An aborted request may still have executed; reconciliation re-reads.
        gate.stopped = true
        gate.grants = []
        await ledger.stopWorkflow()
        await page.close().catch(() => {})
        let leftovers: string[] = []
        try { leftovers = await reconcileLedger(ledger) } catch { leftovers = ['ledger'] }
        if (leftovers.length > 0) {
          const cleanupFailure = new Error(`Live cleanup smoke ledger reconciliation failed for ${leftovers.length} run-owned fixture(s) (${leftovers.join(', ')}); cleanup pending, diagnostics suppressed`)
          workflowFailure = workflowFailure ? new Error(`${workflowFailure.message}; ${cleanupFailure.message}`) : cleanupFailure
        } else if (!workflowFailure) {
          marker(viewport, 'CLEANUP-ledger-reconciled')
        }
      }
      if (workflowFailure) throw workflowFailure
    })
  })
}
