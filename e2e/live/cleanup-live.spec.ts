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
/** Workflow budget per viewport; cleanup gets the rest of the test timeout. Two viewports fit the 600 s Job deadline. */
const workflowDeadlineMs = 150_000
const testTimeoutMs = 240_000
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
// Fixture ledger: every fixture is registered by stable UUID the moment creation succeeds. Helper operations accept
// only registered ids (plus the bounded creation and page-1 list reads), so nothing outside this run is touched.
// ---------------------------------------------------------------------------------------------------------------

type Fixture = { kind: 'policy' | 'identity'; alias: string; id: string; name: string }

class Ledger {
  readonly fixtures: Fixture[] = []
  /** Ids seen on the first pages before any creation. Create is an upsert, so a fixture must never resolve to one of these. */
  readonly preexisting = new Set<string>()
  register(kind: Fixture['kind'], alias: string, id: unknown, name: unknown) {
    check(typeof id === 'string' && uuidPattern.test(id) && typeof name === 'string' && name.length > 0, `ledger-register-${alias}`)
    check(kind === 'policy' || accessKeyPattern.test(name), `ledger-register-${alias}`)
    check(!this.preexisting.has(id), `ledger-preexisting-${alias}`)
    check(!this.fixtures.some(fixture => fixture.id === id || fixture.alias === alias), `ledger-duplicate-${alias}`)
    if (this.fixtures.length >= 16) fail('ledger-budget')
    const fixture = { kind, alias, id, name }
    this.fixtures.push(fixture)
    return fixture
  }
  get(alias: string) { return this.fixtures.find(fixture => fixture.alias === alias) ?? fail(`ledger-missing-${alias}`) }
  owns(id: string) { return this.fixtures.some(fixture => fixture.id === id) }
  ownsName(name: string) { return this.fixtures.some(fixture => fixture.name === name) }
}

type HelperResult = { status: number; body: unknown }

/** Normal declared operations for fixture setup, race and verification. Never logs; returns parsed JSON only. */
async function helper(ledger: Ledger, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<HelperResult> {
  const allowed = [
    ['POST', /^\/admin\/ui\/policies$/],
    ['POST', /^\/admin\/credentials$/],
    ['GET', /^\/admin\/ui\/policies\?limit=100$/],
    ['GET', /^\/admin\/ui\/identity-pages\?limit=100$/],
    ['GET', /^\/admin\/ui\/policies\/([0-9a-f-]{36})$/],
    ['DELETE', /^\/admin\/ui\/policies\/([0-9a-f-]{36})$/],
    ['GET', /^\/admin\/ui\/identities\/([0-9a-f-]{36})$/],
    ['GET', /^\/admin\/ui\/identities\/([0-9a-f-]{36})\/deletion-review$/],
    ['DELETE', /^\/admin\/ui\/identities\/([0-9a-f-]{36})$/],
    ['PUT', /^\/admin\/credentials\/(AKIA[A-Z0-9]{16})$/],
    ['POST', /^\/admin\/credentials\/(AKIA[A-Z0-9]{16})\/policies$/],
  ] as const
  const rule = allowed.find(([verb, pattern]) => verb === method && pattern.test(path))
  check(rule !== undefined, 'helper-operation-not-allowlisted')
  const target = rule[1].exec(path)?.[1]
  if (target !== undefined) check(uuidPattern.test(target) ? ledger.owns(target) : ledger.ownsName(target), 'helper-target-not-owned')
  const response = await fetch(`${controlOrigin}${path}`, {
    method,
    headers: { authorization: `Bearer ${adminKey}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(helperTimeoutMs),
  })
  const text = await response.text()
  let parsed: unknown = null
  try { parsed = text ? JSON.parse(text) : null } catch { parsed = null }
  return { status: response.status, body: parsed }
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
  const created = await helper(ledger, 'POST', '/admin/ui/policies', { name, description: 'UI cleanup smoke fixture', document: JSON.parse(allowDocument) })
  check(created.status === 201, `fixture-policy-create-${alias}`)
  const detail = created.body as PolicyDetail
  return ledger.register('policy', alias, detail.policy?.id, detail.policy?.name)
}

async function createIdentityFixture(ledger: Ledger, alias: string, azureAccount: string) {
  // Minimal metadata-only virtual identity: managed identity, no azure_key, no s3_access_key (the server generates the key).
  const created = await helper(ledger, 'POST', '/admin/credentials', { azure_account: azureAccount, use_managed_identity: true, access_mode: 'virtual' })
  check(created.status === 201, `fixture-identity-create-${alias}`)
  // The one-time secret in this response is never read or kept; only the stable id and access key are registered.
  const body = created.body as { credential_id?: unknown; s3_access_key?: unknown }
  return ledger.register('identity', alias, body.credential_id, body.s3_access_key)
}

async function policyGone(ledger: Ledger, id: string) { return (await helper(ledger, 'GET', policyPath(id))).status === 404 }
async function identityGone(ledger: Ledger, id: string) { return (await helper(ledger, 'GET', identityPath(id))).status === 404 }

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

/** Removes every registered fixture through normal reviewed deletes (identities first), then proves absence. */
async function reconcileLedger(ledger: Ledger) {
  const failures: string[] = []
  for (const fixture of ledger.fixtures.filter(item => item.kind === 'identity')) {
    try {
      const review = await helper(ledger, 'GET', reviewPath(fixture.id))
      if (review.status === 404) continue
      const token = (review.body as IdentityReview | null)?.impact_token
      const removed = review.status === 200 && typeof token === 'string' ? await helper(ledger, 'DELETE', identityPath(fixture.id), { expected_impact_token: token }) : null
      if (!removed || ![204, 404].includes(removed.status)) failures.push(fixture.alias)
    } catch { failures.push(fixture.alias) }
  }
  for (const fixture of ledger.fixtures.filter(item => item.kind === 'policy')) {
    try {
      const detail = await helper(ledger, 'GET', policyPath(fixture.id))
      if (detail.status === 404) continue
      const read = detail.body as PolicyDetail | null
      const removed = detail.status === 200 && read?.policy.name === fixture.name ? await helper(ledger, 'DELETE', policyPath(fixture.id), { expected_impact_token: read.impact_token }) : null
      if (!removed || ![200, 404].includes(removed.status)) failures.push(fixture.alias)
    } catch { failures.push(fixture.alias) }
  }
  for (const fixture of ledger.fixtures) {
    try {
      if (!(fixture.kind === 'policy' ? await policyGone(ledger, fixture.id) : await identityGone(ledger, fixture.id))) failures.push(fixture.alias)
    } catch { failures.push(fixture.alias) }
  }
  return [...new Set(failures)]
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
      const ledger = new Ledger()
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8)
      const tag = viewport === 'desktop' ? 'd' : 'm'
      const policyName = (n: number) => `UiCleanup${suffix}${tag}${n}`
      const account = (n: number) => `uicln${suffix}${tag}${n}`
      const entries = recordRequests(page)
      const sentinelsBefore = new Map<string, string>()
      let stage = 'PRE-isolation'
      let workflowFailure: Error | null = null

      const step = async (id: StepId, body: () => Promise<void>) => {
        stage = id
        await test.step(id, async () => {
          try { await body() } catch (error) { if (error instanceof StageFailure) throw error; fail(id) }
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
          const [created] = await Promise.all([
            page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/admin/ui/policies'),
            dialog.getByRole('button', { name: 'Confirm change' }).click(),
          ])
          check(created.status() === 201, 'A14-policy-create-status')
          const detail = await created.json() as PolicyDetail
          ledger.register('policy', 'P1', detail.policy?.id, detail.policy?.name)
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
          await expect(page.getByText('Up to 20 per run')).toBeVisible()
          await expect(page.getByText('Other pages may contain more unattached policies')).toHaveCount(0)
          // Every selectable row is a run-owned fixture, so the bulk selector cannot select a foreign candidate.
          const labels = await page.getByRole('checkbox', { name: /^Select .+ for cleanup$/ }).evaluateAll(boxes => boxes.map(box => box.getAttribute('aria-label') ?? ''))
          const names = labels.map(label => label.replace(/^Select /, '').replace(/ for cleanup$/, ''))
          check(names.length === 7 && owned(names) && names.join() === candidates.join(), 'A1-policy-bulk-scope-owned')
          await page.getByRole('button', { name: 'Select unattached' }).click()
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
          check(confirmedPolicies.length === 4 && [2, 3, 4, 6].every(n => confirmedPolicies.includes(policyName(n))), 'A3-policy-confirmed-set')
          const attach = await helper(ledger, 'POST', `/admin/credentials/${ledger.get('I2').name}/policies`, { policy_name: ledger.get('P2').name })
          check([200, 201].includes(attach.status), 'A4-policy-race-attach')
          const p6 = ledger.get('P6')
          const detail = await helper(ledger, 'GET', policyPath(p6.id))
          check(detail.status === 200, 'A8-policy-race-read')
          const removed = await helper(ledger, 'DELETE', policyPath(p6.id), { expected_impact_token: (detail.body as PolicyDetail).impact_token })
          check(removed.status === 200, 'A8-policy-race-remove')
          policyRunStart = entries.length
          const started = Date.now()
          await dialog.getByRole('button', { name: 'Delete 4 policies' }).click()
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
          await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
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
          const [removed] = await Promise.all([
            page.waitForResponse(response => response.request().method() === 'DELETE' && new URL(response.url()).pathname === policyPath(p1.id)),
            dialog.getByRole('button', { name: `Delete ${p1.name}` }).click(),
          ])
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
          const [created] = await Promise.all([
            page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/admin/credentials'),
            dialog.getByRole('button', { name: 'Create identity', exact: true }).click(),
          ])
          check(created.status() === 201, 'A14-identity-create-status')
          // Only the stable id and access key are kept; the one-time secret is acknowledged and dismissed unread.
          const body = await created.json() as { credential_id?: unknown; s3_access_key?: unknown }
          ledger.register('identity', 'I1', body.credential_id, body.s3_access_key)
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
          await expect(page.getByText('Up to 20 per run')).toBeVisible()
          await expect(page.getByText('Other pages may contain more cleanup candidates')).toHaveCount(0)
          const labels = await page.getByRole('checkbox', { name: /^Select .+ for cleanup$/ }).evaluateAll(boxes => boxes.map(box => box.getAttribute('aria-label') ?? ''))
          const keys = labels.map(label => label.replace(/^Select /, '').replace(/ for cleanup$/, ''))
          check(keys.length === 6 && owned(keys), 'A1-identity-bulk-scope-owned')
          await page.getByRole('button', { name: 'Select listed candidates' }).click()
          await expect(identityTrigger(6)).toBeVisible()
          await identityBox('I1').uncheck()
          await identityBox('I5').uncheck()
          await expect(identityTrigger(4)).toBeVisible()
        })

        await step('A2-identity-view-transition', async () => {
          await page.locator('.identity-view-filter select').selectOption('direct')
          await expect(page.getByText('Up to 20 per run')).toHaveCount(0)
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
          await expect(identityDialog).toContainText('Counts come from the review')
          await expect(identityDialog).toContainText('Active STS sessions are those unexpired at review time')
          // I4 changes through an ordinary update while the confirmation is open (A6).
          const update = await helper(ledger, 'PUT', `/admin/credentials/${ledger.get('I4').name}`, { enabled: false })
          check(update.status === 200, 'A6-identity-race-update')
          identityRunStart = entries.length
          const started = Date.now()
          await identityDialog.getByRole('button', { name: 'Delete 3 identities' }).click()
          const result = page.getByRole('status').filter({ hasText: 'deleted' })
          await expect(result).toContainText('3 deleted, 1 failed, 0 need verification.')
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
          await identityDialog.getByRole('button', { name: 'Delete 1 identities' }).click()
          await expect(page.getByRole('status').filter({ hasText: 'deleted' })).toContainText('1 deleted, 0 failed, 0 need verification.')
          const retry = since(mark).filter(entry => entry.path.startsWith(identityPath(i4.id)))
          check(retry.map(entry => `${entry.method} ${entry.path}`).join() === [`GET ${reviewPath(i4.id)}`, `DELETE ${identityPath(i4.id)}`].join(), 'A6-identity-retry-fresh-review')
          check(await statusOf(retry[1]) === 204 && await tokenMatches(entries, retry[1], reviewPath(i4.id)), 'A6-identity-retry-delete')
          check(await identityGone(ledger, i4.id), 'A6-identity-retry-absent')
        })

        await step('A9-identity-result-focus', async () => {
          await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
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
          const [removed] = await Promise.all([
            page.waitForResponse(response => response.request().method() === 'DELETE' && new URL(response.url()).pathname === `/admin/credentials/${i1.name}`),
            dialog.getByRole('button', { name: `Delete ${i1.name}`, exact: true }).click(),
          ])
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
        // Stop all browser activity of this run before reconciling the ledger.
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
