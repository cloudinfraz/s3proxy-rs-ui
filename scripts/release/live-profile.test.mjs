// Scope of the live Playwright config, checked by listing (no test is executed, no server is started).
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('../../', import.meta.url).pathname

/** Lists the live suite under the given environment. The remote base URL keeps Playwright from configuring a local web server. */
function list(env = {}) {
  const run = spawnSync('npx', ['playwright', 'test', '--config', 'e2e/config/playwright.live.config.ts', '--list'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120_000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, UI_E2E_BASE_URL: 'https://127.0.0.1:8443', ...env },
  })
  const titles = run.stdout.split('\n').filter(line => / › /.test(line)).map(line => line.trim().replace(/^[^ ]+:\d+:\d+ › /, ''))
  return { status: run.status, titles, output: `${run.stdout}\n${run.stderr}` }
}

const defaultTitles = [
  'desktop › UI068-LIVE real login, contract reads, validation errors and logout',
  'desktop › UI078-LIVE admin key create, disable, enable and delete reach the backend',
  'mobile › UI068-LIVE real login, contract reads, validation errors and logout',
  'mobile › UI078-LIVE admin key create, disable, enable and delete reach the backend',
]

test('default live profile lists exactly UI068-LIVE and UI078-LIVE on desktop and mobile', () => {
  const run = list()
  assert.equal(run.status, 0, run.output)
  assert.deepEqual(run.titles, defaultTitles)
  assert.ok(run.titles.every(title => !title.includes('UI077-LIVE')))
})

test('backend-coordinated mode adds only UI077-LIVE to the default scope', () => {
  const run = list({ UI_E2E_BACKEND_COORDINATED: '1' })
  assert.equal(run.status, 0, run.output)
  assert.deepEqual(run.titles.filter(title => !title.includes('UI077-LIVE')), defaultTitles)
  assert.deepEqual(run.titles.filter(title => title.includes('UI077-LIVE')).map(title => title.split(' › ')[0]), ['desktop', 'mobile'])
})

/** Loads the live config under the given environment in a separate process and returns its settings. */
function load(env = {}) {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', "const c = (await import('./e2e/config/playwright.live.config.ts')).default; console.log(JSON.stringify({ ...c, grep: c.grep?.source ?? null, hasWebServer: c.webServer !== undefined }))"], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
  })
  return { status: run.status, config: run.status === 0 ? JSON.parse(run.stdout) : null, output: run.stderr }
}

test('cleanup-smoke profile lists exactly the dedicated spec on desktop and mobile', () => {
  const run = list({ UI_E2E_LIVE_PROFILE: 'cleanup-smoke' })
  assert.equal(run.status, 0, run.output)
  assert.deepEqual(run.titles, ['desktop', 'mobile'].map(viewport => `${viewport} › UICLEANUP-LIVE policy and identity cleanup, create and single delete on run-owned fixtures`))
  assert.ok(run.output.split('\n').filter(line => / › /.test(line)).every(line => line.trim().startsWith('cleanup-live.spec.ts:')))
})

test('explicit default profile equals the implicit default and never lists the cleanup spec', () => {
  for (const env of [{ UI_E2E_LIVE_PROFILE: 'default' }, { UI_E2E_LIVE_PROFILE: 'default', UI_E2E_BACKEND_COORDINATED: '1' }]) {
    const run = list(env)
    assert.equal(run.status, 0, run.output)
    assert.ok(run.titles.length >= 4)
    assert.ok(run.titles.every(title => !title.includes('UICLEANUP-LIVE')))
  }
  assert.deepEqual(list({ UI_E2E_LIVE_PROFILE: 'default' }).titles, defaultTitles)
})

for (const [label, env] of [
  ['an unknown profile', { UI_E2E_LIVE_PROFILE: 'cleanup' }],
  ['an empty profile', { UI_E2E_LIVE_PROFILE: '' }],
  ['cleanup-smoke with backend-coordinated selection', { UI_E2E_LIVE_PROFILE: 'cleanup-smoke', UI_E2E_BACKEND_COORDINATED: '1' }],
  ['cleanup-smoke with a disabled backend-coordinated flag', { UI_E2E_LIVE_PROFILE: 'cleanup-smoke', UI_E2E_BACKEND_COORDINATED: '0' }],
]) {
  test(`live config fails closed for ${label}`, () => {
    const run = list(env)
    assert.notEqual(run.status, 0)
    assert.deepEqual(run.titles, [])
  })
}

test('cleanup-smoke profile: dedicated file, one worker, no retries, no artifacts, output in /tmp, no local server remotely', () => {
  const { status, config, output } = load({ UI_E2E_LIVE_PROFILE: 'cleanup-smoke', UI_E2E_BASE_URL: 'https://127.0.0.1:8443' })
  assert.equal(status, 0, output)
  assert.equal(config.testDir, '../live')
  assert.equal(config.testMatch, 'cleanup-live.spec.ts')
  assert.equal(config.grep, 'UICLEANUP-LIVE')
  assert.equal(config.workers, 1)
  assert.equal(config.retries, 0)
  assert.equal(config.fullyParallel, false)
  assert.equal(config.preserveOutput, 'never')
  assert.match(config.outputDir, /^\/tmp\//)
  assert.equal(config.reporter, 'list')
  assert.deepEqual([config.use.trace, config.use.screenshot, config.use.video], ['off', 'off', 'off'])
  assert.equal(config.hasWebServer, false)
})

test('default profile keeps its historical settings', () => {
  const { status, config, output } = load({ UI_E2E_BASE_URL: 'https://127.0.0.1:8443' })
  assert.equal(status, 0, output)
  assert.equal(config.grep, 'UI068-LIVE|UI078-LIVE')
  assert.equal(config.testIgnore, 'cleanup-live.spec.ts')
  assert.equal(config.outputDir, '/tmp/s3proxy-ui-live-results')
  assert.deepEqual([config.workers, config.retries, config.preserveOutput], [1, 0, 'never'])
  assert.deepEqual([config.use.trace, config.use.screenshot, config.use.video], ['off', 'off', 'off'])
  assert.equal(config.hasWebServer, false)
})

test('cleanup spec source policy: allowlisted output, generic failures, finite deadlines, ledger-scoped helpers, cleanup in finally', async () => {
  const { readFileSync } = await import('node:fs')
  const spec = readFileSync(`${root}e2e/live/cleanup-live.spec.ts`, 'utf8')
  // Output: only the fixed marker, fixture intent, fixture registration and metric lines; nothing else is logged.
  const logs = [...spec.matchAll(/console\.(log|info|warn|error|debug)\(([^\n]*)\)/g)]
  assert.equal(logs.length, 4)
  assert.ok(logs.every(([, method]) => method === 'log'))
  assert.match(logs[0][2], /^`UICLEANUP-LIVE run=\$\{runId\} profile=cleanup-smoke viewport=\$\{viewport\} step=\$\{step\} result=passed`$/)
  assert.match(logs[1][2], /^`UICLEANUP-INTENT run=\$\{runId\} viewport=\$\{this\.viewport\} kind=\$\{kind\} alias=\$\{alias\} handle=\$\{handle\}`$/)
  assert.match(logs[2][2], /^`UICLEANUP-LEDGER run=\$\{runId\} viewport=\$\{this\.viewport\} kind=\$\{kind\} alias=\$\{alias\} id=\$\{id\}`$/)
  assert.match(logs[3][2], /^`UICLEANUP-METRIC run=\$\{runId\} viewport=\$\{viewport\} policy_run_requests=\$\{policyRunRequests\} policy_run_ms=\$\{policyRunMs\} identity_review_requests=4 identity_run_ms=\$\{identityRunMs\} max_review_bytes=\$\{maxReviewBytes\}`$/)
  // The intent handle is validated as a plain alphanumeric name before it is printed.
  assert.ok(spec.indexOf('/^[A-Za-z0-9]{3,64}$/.test(handle)') < spec.indexOf('console.log(`UICLEANUP-INTENT'))
  assert.doesNotMatch(spec, /process\.stdout|process\.stderr|testInfo\.attach|test\.info\(\)\.attach|\.har\b|storageState|screenshot\(|tracing\./)
  // Secrets and tokens never enter a message: errors are fixed stage codes; tokens are compared, never interpolated.
  const interpolations = [...spec.matchAll(/new (?:StageFailure|Error)\(`([^`]*)`\)|(?:fail\(|, )`([^`]*)`\)/g)].flatMap(match => [...(match[1] ?? match[2]).matchAll(/\$\{([^}]*)\}/g)].map(inner => inner[1]))
  assert.ok(interpolations.length > 5)
  assert.deepEqual([...new Set(interpolations)].filter(value => !['stage', 'alias', 'fixture.alias', 'id', 'n', 'pageLimit', 'entry.path', 'leftovers.length', "leftovers.join(', ')", 'workflowFailure.message', 'cleanupFailure.message'].includes(value)), [])
  assert.equal(spec.match(/\$\{adminKey\}/g)?.length, 1, 'the admin key is interpolated only into the helper authorization header')
  assert.match(spec, /authorization: `Bearer \$\{adminKey\}`/)
  assert.doesNotMatch(spec, /s3_secret_key/)
  assert.match(spec, /diagnostics suppressed/)
  assert.ok(!/throw error\b|throw cause\b|new Error\(`[^`]*\$\{(error|cause)/.test(spec.replace('if (error instanceof StageFailure) throw error', '')), 'only generic stage failures are rethrown')
  // Finite deadlines and cleanup in finally, after the page is closed.
  assert.match(spec, /test\.setTimeout\(testTimeoutMs\)/)
  assert.match(spec, /AbortSignal\.timeout\(Math\.min\(helperTimeoutMs, remaining\)\)/)
  assert.match(spec, /workflowDeadlineMs/)
  assert.match(spec, /finally \{[\s\S]*gate\.stopped = true[\s\S]*await ledger\.stopWorkflow\(\)[\s\S]*page\.close\(\)[\s\S]*reconcileLedger\(ledger\)/)
  // Helpers only touch registered fixtures and an allowlist of declared operations; no page walking.
  assert.match(spec, /helper-target-not-owned/)
  assert.match(spec, /helper-operation-not-allowlisted/)
  assert.doesNotMatch(spec, /after_id=/)
  assert.doesNotMatch(spec, /UI_E2E_BACKEND_COORDINATED === '1'|UI077|S3_ENDPOINT|listBuckets/)
  // Bulk selection happens only after proving every selectable candidate on the page is run-owned.
  assert.ok(spec.indexOf("'A1-policy-bulk-scope-owned'") < spec.indexOf("name: 'Select unattached on this page'"))
  assert.ok(spec.indexOf("'A1-identity-bulk-scope-owned'") < spec.indexOf("name: 'Select listed candidates on this page'"))
  assert.ok(spec.indexOf("'PRE-isolation-foreign-policy-candidate'") < spec.indexOf('createPolicyFixture(ledger, `P${n}`'))
})

test('cleanup spec matches the backend-confirmed fixture contract (backend d00ebd7)', async () => {
  const { readFileSync } = await import('node:fs')
  const spec = readFileSync(`${root}e2e/live/cleanup-live.spec.ts`, 'utf8')
  // Access keys are server generated (^AKIA[A-Z0-9]{16}$): never sent, invented, or matched loosely.
  assert.match(spec, /const accessKeyPattern = \/\^AKIA\[A-Z0-9\]\{16\}\$\//)
  assert.doesNotMatch(spec, /s3_access_key:/)
  assert.doesNotMatch(spec, /\[A-Za-z0-9\]\+/)
  assert.ok(spec.includes("{ method: 'PUT', pattern: /^\\/admin\\/credentials\\/(AKIA[A-Z0-9]{16})$/, target: 'access-key' }"))
  assert.ok(spec.includes("{ method: 'POST', pattern: /^\\/admin\\/credentials\\/(AKIA[A-Z0-9]{16})\\/policies$/, target: 'access-key' }"))
  assert.match(spec, /accessKeyPattern\.test\(name\)/)
  // Minimal virtual identity: managed identity, no azure_key; create is an upsert, so pre-existing ids are refused.
  const creates = [...spec.matchAll(/helper\(ledger, 'POST', '\/admin\/credentials', (\{[^}]*\})\)/g)].map(match => match[1])
  assert.deepEqual(creates, ["{ azure_account: azureAccount, use_managed_identity: true, access_mode: 'virtual' }"])
  assert.doesNotMatch(spec, /use_managed_identity: false|azure_key:/)
  assert.match(spec, /ledger-preexisting-/)
  assert.ok(spec.indexOf('ledger.preexisting.add(id)') < spec.indexOf('createPolicyFixture(ledger, `P${n}`'))
  // updateCredential is the legacy route, not under /admin/ui; legacy attach answers 201, or 200 when already attached.
  assert.match(spec, /helper\(ledger, 'PUT', `\/admin\/credentials\/\$\{ledger\.get\('I4'\)\.name\}`, \{ enabled: false \}\)/)
  assert.doesNotMatch(spec, /'PUT', `?\/admin\/ui\/(credentials|identities)/)
  assert.match(spec, /\[200, 201\]\.includes\(attach\.status\)/)
  // Attachment is observed through the counts only; unsupported list filters and audit windows are never sent.
  assert.doesNotMatch(spec, /attachment_state|name_prefix|\/admin\/audit/)
  assert.match(spec, /credential_attachment_count === 1/)
})

test('cleanup spec stop barrier, budgets, creation intents, write gate and reconciliation (PR #216 review)', async () => {
  const { readFileSync } = await import('node:fs')
  const spec = readFileSync(`${root}e2e/live/cleanup-live.spec.ts`, 'utf8')
  const ms = name => Number(spec.match(new RegExp(`const ${name} = ([0-9_]+)`))[1].replaceAll('_', ''))
  // Budgets: workflow deadline, one stop-barrier helper timeout, a fixed cleanup budget, margin; two viewports fit 600 s.
  assert.match(spec, /const testTimeoutMs = workflowDeadlineMs \+ helperTimeoutMs \+ cleanupBudgetMs \+ 20_000/)
  assert.ok(2 * (ms('workflowDeadlineMs') + ms('helperTimeoutMs') + ms('cleanupBudgetMs') + 20_000) <= 600_000)
  // Stop barrier: new workflow requests refused, in-flight ones aborted and awaited before reconciliation.
  assert.match(spec, /check\(this\.phase === phase, 'helper-phase-closed'\)/)
  assert.match(spec, /this\.stopSignal\.abort\(\)\n\s*await Promise\.allSettled\(\[\.\.\.this\.inflight\]\)/)
  assert.match(spec, /check\(remaining > 0, 'cleanup-budget-exhausted'\)/)
  // Creation intent is printed before every create request and the UUID registered only against its pending intent.
  for (const [intent, request] of [
    ["ledger.intend('policy', alias, name)", "helper(ledger, 'POST', '/admin/ui/policies'"],
    ["ledger.intend('identity', alias, azureAccount)", "helper(ledger, 'POST', '/admin/credentials'"],
    ["ledger.intend('policy', 'P1', policyName(1))", "name: 'Confirm change' }).click(),\n          ]))"],
    ["ledger.intend('identity', 'I1', account(1))", "name: 'Create identity', exact: true }).click(),\n          ]))"],
  ]) {
    assert.ok(spec.indexOf(intent) > 0 && spec.indexOf(intent) < spec.indexOf(request), `${intent} precedes its request`)
  }
  assert.match(spec, /intent\.state === 'pending' && intent\.kind === kind && intent\.handle === handle/)
  assert.match(spec, /ledger\.unresolved\(\)\.map\(alias => `\$\{alias\}:unresolved`\)/)
  assert.doesNotMatch(spec, /startsWith\('UiCleanup'\)|startsWith\('uicln'\)/, 'no sweep by name prefix')
  // Browser writes are gated before they are sent: every UI mutation runs inside an explicit grant.
  assert.match(spec, /page\.route\(\(\) => true/)
  assert.match(spec, /if \(!granted\) \{\n\s*state\.violations \+= 1\n\s*return route\.abort\('blockedbyclient'\)/)
  assert.match(spec, /check\(gate\.violations === 0, `\$\{id\}-browser-write-outside-grant`\)/)
  const clicks = ["'Delete 4 policies'", "`Delete ${p1.name}` }).click()", "'Delete 3 identities' }).click()", "'Delete 1 identities' }).click()", "`Delete ${i1.name}`, exact: true }).click(),", "name: 'Confirm change' }).click(),\n          ]))", "name: 'Create identity', exact: true }).click(),\n          ]))"]
  for (const click of clicks) {
    const at = spec.indexOf(click)
    assert.ok(at > 0, click)
    assert.ok(spec.lastIndexOf('await granted(', at) > spec.lastIndexOf('await step(', at), `${click} runs inside a grant`)
  }
  // Reconciliation verifies identity and known dependencies before deleting, and never trusts a fresh review alone.
  assert.match(spec, /seen\?\.credential_id !== fixture\.id \|\| seen\.s3_access_key !== fixture\.name/)
  assert.match(spec, /read\.policy_attachment_count >= minimum && read\.policy_attachment_count <= maximum/)
  assert.match(spec, /read\.policy\.credential_attachment_count === 0 && read\.policy\.role_attachment_count === 0/)
  // A5: the full STS and freshness description with the actual review time; identical to the production text.
  const production = readFileSync(`${root}src/features/identities/identity-review.ts`, 'utf8').match(/return `(Deletes each selected identity[^`]*)`/)[1]
  const expected = spec.match(/const stsReviewDescription = \(when: string\) => `([^`]*)`/)[1]
  assert.equal(expected, production.replace('${plus}', ''))
  assert.match(spec, /identityDialog\.getByText\(stsReviewDescription\(when\), \{ exact: true \}\)/)
  // A9: only the result region or a still-enabled trigger counts as focus.
  assert.equal(spec.match(/expect\.poll\(\(\) => focusOnResultOrEnabledTrigger\(page\)\)\.toBe\(true\)/g)?.length, 2)
  assert.doesNotMatch(spec, /document\.activeElement !== document\.body/)
})
