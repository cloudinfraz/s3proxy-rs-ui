// Live profile selection and the cleanup-smoke gate of scripts/deploy/test-ui-aks-live-job.sh.
// kubectl is a local stub on PATH (no cluster is contacted); `kubectl logs` returns a synthetic list-reporter log in
// which @RUN_ID@ is replaced by the run id the wrapper generated for its Job.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'

const script = new URL('./test-ui-aks-live-job.sh', import.meta.url).pathname
const source = readFileSync(script, 'utf8')
const spec = readFileSync(new URL('../../e2e/live/cleanup-live.spec.ts', import.meta.url), 'utf8')

// FAKE_PRESENT lists resource name prefixes that `get <kind> <name> --ignore-not-found -o name` still reports.
const fakeKubectl = `#!/usr/bin/env bash
set -u
printf '%s\\n' "$*" >>"$FAKE_DIR/calls.log"
args=" $* "
case "$args" in
  *" apply -f - "*)
    count=$(ls "$FAKE_DIR"/manifest-*.yaml 2>/dev/null | wc -l)
    cat >"$FAKE_DIR/manifest-$count.yaml"
    exit 0 ;;
  *" --ignore-not-found -o name "*)
    for prefix in \${FAKE_PRESENT:-}; do case "$args" in *" $prefix"*) echo "present/$prefix" ;; esac; done
    exit 0 ;;
  *" config current-context "*) echo "$FAKE_CONTEXT"; exit 0 ;;
  *" get namespace kube-system "*) echo "$FAKE_UID"; exit 0 ;;
  *" auth can-i "*) echo yes; exit 0 ;;
  *" get secret "*) echo '{"data":{"APP_MIGRATOR_DATABASE__URL":"c3ludGhldGlj"}}'; exit 0 ;;
  *" get deployment "*) echo "fakeacr.azurecr.io/s3proxy-control@sha256:${'b'.repeat(64)}"; exit 0 ;;
  *" get jobs -l "*) exit 0 ;;
  *" create secret tls "*) echo 'kind: Secret'; exit 0 ;;
  *" wait "*) exit 0 ;;
  *" get job "*" -o json "*) echo "{\\"status\\":{\\"conditions\\":[{\\"type\\":\\"$FAKE_RESULT\\",\\"status\\":\\"True\\"}]}}"; exit 0 ;;
  *" logs "*)
    run_id=$(printf '%s' "$*" | sed -E 's/.*job\\/s3proxy-ui-live-test-([0-9]+-[0-9]+).*/\\1/')
    sed "s/@RUN_ID@/$run_id/g" "$FAKE_DIR/job-log.txt"
    exit 0 ;;
  *" delete "*) exit 0 ;;
esac
echo "unexpected fake kubectl call: $*" >&2
exit 97
`

const approvedEnv = {
  UI_LIVE_TEST_APPROVAL: 'I_APPROVE_DEV_AKS_LIVE_MUTATION',
  EXPECTED_KUBE_CONTEXT: 'synthetic-context',
  EXPECTED_CLUSTER_UID: 'synthetic-uid',
  LIVE_TEST_IMAGE: `fakeacr.azurecr.io/s3proxy-ui-live-test@sha256:${'a'.repeat(64)}`,
  UI_BASE_URL: 'http://s3proxy-ui:8080',
  S3_ENDPOINT: 'http://s3proxy-data:8080',
}

/** Runs the wrapper; `prepare(dir, out)` may shape the output root first. Returns calls, manifests and every output file. */
function runWrapper({ env = {}, jobLog, result = 'Complete', present = '', prepare = () => {} }) {
  const dir = mkdtempSync(join(tmpdir(), 'ui-live-profile-stub-'))
  try {
    const bin = join(dir, 'bin')
    const out = join(dir, 'out')
    mkdirSync(bin)
    writeFileSync(join(bin, 'kubectl'), fakeKubectl)
    chmodSync(join(bin, 'kubectl'), 0o755)
    writeFileSync(join(dir, 'job-log.txt'), jobLog)
    const outputRoot = prepare(dir, out) ?? out
    const run = spawnSync('bash', [script], {
      encoding: 'utf8',
      timeout: 60_000,
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir, FAKE_DIR: dir, FAKE_CONTEXT: 'synthetic-context', FAKE_UID: 'synthetic-uid', FAKE_RESULT: result, FAKE_PRESENT: present, OUTPUT_DIR: outputRoot, ...approvedEnv, ...env },
    })
    const calls = existsSync(join(dir, 'calls.log')) ? readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean) : []
    const manifests = readdirSync(dir).filter(name => name.startsWith('manifest-')).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0])).map(name => readFileSync(join(dir, name), 'utf8'))
    const files = {}
    const modes = {}
    const walk = (base, prefix = '') => {
      if (!existsSync(base) || lstatSync(base).isSymbolicLink()) return
      for (const name of readdirSync(base)) {
        const path = join(base, name)
        modes[prefix + name] = statSync(path).mode & 0o777
        if (statSync(path).isDirectory()) walk(path, `${prefix}${name}/`)
        else files[prefix + name] = readFileSync(path, 'utf8')
      }
    }
    walk(out)
    const runDir = Object.keys(modes).find(name => /^cleanup-smoke-[0-9]+-[0-9]+$/.test(name)) ?? null
    const inRun = name => runDir ? files[`${runDir}/${name}`] ?? null : null
    return {
      status: run.status, stderr: run.stderr, calls, manifests, files, modes, runDir,
      evidence: inRun('evidence.json') && JSON.parse(inRun('evidence.json')),
      defaultEvidence: files['evidence.json'] ? JSON.parse(files['evidence.json']) : null,
      testResult: inRun('test-result.json') && JSON.parse(inRun('test-result.json')),
      summary: inRun('cleanup-summary.txt'),
      failureRecord: inRun('failure-record.txt'),
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const testJob = manifests => manifests.find(manifest => /app\.kubernetes\.io\/component: ui-live-test\n/.test(manifest)) ?? ''
const cleanedUp = calls => calls.some(call => / delete secret s3proxy-ui-live-key-/.test(call)) && calls.some(call => / delete secret s3proxy-ui-live-tls-/.test(call))

/** The fixed manifest as the spec declares it. */
const specSteps = [...spec.match(/const cleanupSteps = \[([\s\S]*?)\] as const/)[1].matchAll(/'([A-Za-z0-9-]+)'/g)].map(match => match[1])
/** The fixed manifest as the wrapper declares it. */
const wrapperSteps = source.match(/CLEANUP_STEPS=\(\n([\s\S]*?)\n\)/)[1].split('\n').map(line => line.trim()).filter(Boolean)
const fixtures = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'I1', 'I2', 'I3', 'I4', 'I5', 'I6']

const title = viewport => `  ✓  1 cleanup-live.spec.ts:408:5 › ${viewport} › UICLEANUP-LIVE policy and identity cleanup, create and single delete on run-owned fixtures (40.0s)`
const markerLine = (viewport, step, run = '@RUN_ID@') => `UICLEANUP-LIVE run=${run} profile=cleanup-smoke viewport=${viewport} step=${step} result=passed`
const metricLine = viewport => `UICLEANUP-METRIC run=@RUN_ID@ viewport=${viewport} policy_run_requests=6 policy_run_ms=900 identity_review_requests=4 identity_run_ms=700 max_review_bytes=383`
const kindOf = alias => alias.startsWith('P') ? 'policy' : 'identity'
const intentLine = (viewport, alias) => `UICLEANUP-INTENT run=@RUN_ID@ viewport=${viewport} kind=${kindOf(alias)} alias=${alias} handle=fixture${viewport[0]}${alias}`
const uuid = (viewport, alias) => `00000000-0000-4000-8000-${String(viewport === 'desktop' ? 100 : 200).padStart(6, '0')}${String(fixtures.indexOf(alias)).padStart(6, '0')}`
const ledgerLine = (viewport, alias) => `UICLEANUP-LEDGER run=@RUN_ID@ viewport=${viewport} kind=${kindOf(alias)} alias=${alias} id=${uuid(viewport, alias)}`

/** A synthetic passing cleanup-smoke log; `edit` rewrites its lines to build the rejection cases. */
function cleanupLog(edit = lines => lines) {
  const lines = ['Running 2 tests using 1 worker', '']
  for (const viewport of ['desktop', 'mobile']) {
    lines.push(...fixtures.flatMap(alias => [intentLine(viewport, alias), ledgerLine(viewport, alias)]))
    lines.push(...specSteps.filter(step => step !== 'CLEANUP-ledger-reconciled').map(step => markerLine(viewport, step)), metricLine(viewport), markerLine(viewport, 'CLEANUP-ledger-reconciled'), title(viewport))
  }
  lines.push('', '  2 passed (80.0s)')
  return edit(lines).join('\n') + '\n'
}

const defaultLog = ['desktop', 'mobile'].flatMap(viewport => [
  `  ✓  1 control-live.spec.ts:111:5 › ${viewport} › UI068-LIVE real login, contract reads, validation errors and logout (2.0s)`,
  `  ✓  2 control-live.spec.ts:418:5 › ${viewport} › UI078-LIVE admin key create, disable, enable and delete reach the backend (2.0s)`,
]).concat(['  4 passed (8.0s)']).join('\n') + '\n'

const cleanupEnv = { UI_E2E_LIVE_PROFILE: 'cleanup-smoke' }

test('the wrapper and the spec declare the same fixed cleanup step manifest and fixture aliases', () => {
  assert.ok(specSteps.length >= 20)
  assert.deepEqual(wrapperSteps, specSteps)
  assert.equal(new Set(specSteps).size, specSteps.length, 'step ids are unique')
  assert.match(source, /CLEANUP_VIEWPORTS=\(desktop mobile\)/)
  assert.match(source, new RegExp(`CLEANUP_FIXTURES=\\(${fixtures.join(' ')}\\)`))
  for (const alias of fixtures) assert.match(spec, new RegExp(alias.startsWith('P') ? "createPolicyFixture\\(ledger, `P\\$\\{n\\}`|'P1'" : "createIdentityFixture\\(ledger, `I\\$\\{n\\}`|'I1'"))
})

for (const [label, env] of [
  ['an unknown profile', { UI_E2E_LIVE_PROFILE: 'cleanup' }],
  ['an empty profile', { UI_E2E_LIVE_PROFILE: '' }],
  ['a profile with extra text', { UI_E2E_LIVE_PROFILE: 'cleanup-smoke default' }],
  ['cleanup-smoke combined with backend-coordinated selection', { UI_E2E_LIVE_PROFILE: 'cleanup-smoke', UI_E2E_BACKEND_COORDINATED: '1' }],
  ['cleanup-smoke combined with a disabled backend-coordinated flag', { UI_E2E_LIVE_PROFILE: 'cleanup-smoke', UI_E2E_BACKEND_COORDINATED: '0' }],
]) {
  test(`${label} is rejected before any kubectl call`, () => {
    const run = runWrapper({ env, jobLog: cleanupLog() })
    assert.equal(run.status, 1)
    assert.deepEqual(run.calls, [])
    assert.equal(run.evidence, null)
  })
}

test('cleanup-smoke rejects a linked output root before any kubectl call', () => {
  const run = runWrapper({ env: cleanupEnv, jobLog: cleanupLog(), prepare: (dir) => { mkdirSync(join(dir, 'real')); symlinkSync(join(dir, 'real'), join(dir, 'link')); return join(dir, 'link') } })
  assert.equal(run.status, 1)
  assert.deepEqual(run.calls, [])
})

test('profile and output validation precede the exit trap and every cluster command in the source', () => {
  for (const guard of ['case "$LIVE_PROFILE" in', 'cleanup-smoke output must be a fresh private run directory']) {
    const at = source.indexOf(guard)
    assert.ok(at > 0, guard)
    for (const marker of ['trap cleanup_on_exit EXIT', 'kubectl config current-context', 'kube auth can-i', 'openssl req']) {
      assert.ok(at < source.indexOf(marker), `${guard} must precede ${marker}`)
    }
  }
})

test('the default profile is forwarded explicitly and keeps its exact four-pass gate and artifacts', () => {
  const run = runWrapper({ jobLog: defaultLog })
  assert.equal(run.status, 0, run.stderr)
  const job = testJob(run.manifests)
  assert.match(job, /- \{name: UI_E2E_LIVE_PROFILE, value: "default"\}/)
  assert.match(job, /- \{name: UI_E2E_RUN_ID, value: "[0-9]+-[0-9]+"\}/)
  assert.doesNotMatch(job, /UI_E2E_BACKEND_COORDINATED/)
  assert.deepEqual(run.defaultEvidence, { schema_version: 1, image: approvedEnv.LIVE_TEST_IMAGE, context: 'synthetic-context', result: 'passed' })
  assert.deepEqual(Object.keys(run.files).sort(), ['evidence.json', 'job.log', 'pass.txt'])
  assert.equal(run.runDir, null)
})

test('the default profile rejects a log that contains cleanup-smoke results', () => {
  const run = runWrapper({ jobLog: defaultLog.replace('  4 passed', `${markerLine('desktop', 'PRE-isolation')}\n  4 passed`) })
  assert.notEqual(run.status, 0)
  assert.equal(run.defaultEvidence, null)
  assert.ok(cleanedUp(run.calls))
})

test('cleanup-smoke: the exact manifest passes; evidence is published only after revocation and resource removal are verified', () => {
  const run = runWrapper({ env: cleanupEnv, jobLog: cleanupLog() })
  assert.equal(run.status, 0, run.stderr)
  const job = testJob(run.manifests)
  assert.match(job, /- \{name: UI_E2E_LIVE_PROFILE, value: "cleanup-smoke"\}/)
  assert.doesNotMatch(job, /UI_E2E_BACKEND_COORDINATED/)
  assert.match(job, /activeDeadlineSeconds: 600/)
  // Fresh private run directory; nothing written outside it, no raw log anywhere.
  assert.match(run.runDir, /^cleanup-smoke-[0-9]+-[0-9]+$/)
  assert.equal(run.modes[run.runDir], 0o700)
  assert.deepEqual(Object.keys(run.files).sort(), ['cleanup-summary.txt', 'evidence.json', 'test-result.json'].map(name => `${run.runDir}/${name}`))
  for (const name of Object.keys(run.files)) assert.equal(run.modes[name], 0o600, name)
  assert.ok(!Object.keys(run.files).some(name => name.endsWith('job.log') || name.endsWith('.partial')))
  assert.deepEqual(run.testResult, { schema_version: 1, profile: 'cleanup-smoke', run_id: run.runDir.replace('cleanup-smoke-', ''), tests: 'passed', fixtures_reconciled: true })
  assert.deepEqual(run.evidence, {
    schema_version: 1, image: approvedEnv.LIVE_TEST_IMAGE, context: 'synthetic-context', profile: 'cleanup-smoke', run_id: run.testResult.run_id,
    steps: specSteps.length * 2, tests: 'passed', fixtures_reconciled: true, credential_revoked: true, run_resources_removed: true, result: 'passed',
  })
  const lines = run.summary.trim().split('\n')
  assert.equal(lines.length, specSteps.length * 2 + 2 + fixtures.length * 4)
  assert.ok(lines.every(line => /^UICLEANUP-(LIVE|METRIC|INTENT|LEDGER) run=[0-9]+-[0-9]+ /.test(line)))
  // Revocation then removal, each verified before evidence.
  assert.ok(run.calls.some(call => / delete job s3proxy-ui-live-revoke-/.test(call)), 'the temporary key is revoked')
  for (const name of ['s3proxy-ui-live-test-', 's3proxy-ui-live-migrate-', 's3proxy-ui-live-revoke-', 's3proxy-ui-live-key-', 's3proxy-ui-live-tls-']) {
    assert.ok(run.calls.some(call => call.includes(` ${name}`) && call.endsWith('--ignore-not-found -o name')), `absence of ${name} is verified`)
  }
  assert.ok(cleanedUp(run.calls))
})

for (const resource of ['s3proxy-ui-live-test-', 's3proxy-ui-live-migrate-', 's3proxy-ui-live-revoke-', 's3proxy-ui-live-key-', 's3proxy-ui-live-tls-']) {
  test(`cleanup-smoke records the test result but publishes no evidence while ${resource}* is still present`, () => {
    const run = runWrapper({ env: cleanupEnv, jobLog: cleanupLog(), present: resource })
    assert.notEqual(run.status, 0)
    assert.equal(run.evidence, null)
    assert.equal(run.testResult?.tests, 'passed', 'the test pass is recorded separately from cleanup')
    assert.ok(!Object.keys(run.files).some(name => name.endsWith('evidence.json') || name.endsWith('.partial')))
  })
}

const rejections = [
  ['the default four-pass count', lines => lines.map(line => line.replace('2 passed', '4 passed'))],
  ['a skipped test', lines => [...lines, '  1 skipped']],
  ['a flaky test', lines => [...lines, '  1 flaky']],
  ['an interrupted test', lines => [...lines, '  1 interrupted']],
  ['a test that did not run', lines => [...lines, '  1 did not run']],
  ['a missing step', lines => lines.filter(line => line !== markerLine('mobile', 'A6-identity-stale-review'))],
  ['a missing cleanup reconciliation', lines => lines.filter(line => line !== markerLine('desktop', 'CLEANUP-ledger-reconciled'))],
  ['a duplicated step', lines => [...lines, markerLine('desktop', 'A3-policy-reviewed-delete')]],
  ['a step with a foreign id', lines => lines.map(line => line === markerLine('desktop', 'A3-policy-reviewed-delete') ? markerLine('desktop', 'A3-policy-bulk-delete') : line)],
  ['a step from another run', lines => lines.map(line => line === markerLine('mobile', 'A1-policy-page-scope') ? markerLine('mobile', 'A1-policy-page-scope', '1-1') : line)],
  ['a step from another viewport', lines => lines.map(line => line === markerLine('mobile', 'SENTINELS-unchanged') ? line.replace('viewport=mobile', 'viewport=tablet') : line)],
  ['a missing viewport title', lines => lines.filter(line => line !== title('mobile'))],
  ['a missing metric line', lines => lines.filter(line => line !== metricLine('desktop'))],
  ['a metric line with an unknown field', lines => lines.map(line => line === metricLine('desktop') ? `${line} extra=1` : line)],
  ['a missing fixture intent', lines => lines.filter(line => line !== intentLine('desktop', 'P3'))],
  ['a fixture registered without its intent', lines => lines.filter(line => line !== intentLine('mobile', 'I4'))],
  ['an unregistered fixture intent', lines => lines.filter(line => line !== ledgerLine('mobile', 'I4'))],
  ['a duplicated fixture registration', lines => [...lines, ledgerLine('desktop', 'P2')]],
  ['two fixtures sharing one id', lines => lines.map(line => line === ledgerLine('mobile', 'P2') ? ledgerLine('mobile', 'P2').replace(uuid('mobile', 'P2'), uuid('mobile', 'P3')) : line)],
  ['a fixture of the wrong kind', lines => lines.map(line => line === ledgerLine('desktop', 'I2') ? line.replace('kind=identity', 'kind=policy') : line)],
  ['a fixture id that is not a UUID', lines => lines.map(line => line === ledgerLine('desktop', 'I3') ? line.replace(/id=.*/, 'id=AKIAABCDEFGHIJKLMNOP') : line)],
  ['a fixture line from another run', lines => lines.map(line => line === intentLine('desktop', 'P5') ? line.replace('@RUN_ID@', '1-1') : line)],
  ['an unrecognized cleanup line', lines => [...lines, 'UICLEANUP-LIVE note']],
  ['a mixed default test', lines => [...lines, '  ✓  3 control-live.spec.ts:111:5 › desktop › UI068-LIVE real login, contract reads, validation errors and logout (2.0s)']],
  ['a backend-coordinated test', lines => [...lines, '  ✓  3 control-live.spec.ts:194:5 › desktop › UI077-LIVE UI policy changes reach the S3 authorization data plane (2.0s)']],
  ['no markers at all (an image without the cleanup profile)', () => defaultLog.trim().split('\n').map(line => line.replace('4 passed', '2 passed'))],
]
for (const [label, edit] of rejections) {
  test(`cleanup-smoke rejects ${label}, publishes no evidence, keeps only an allowlisted failure record and still cleans up`, () => {
    const run = runWrapper({ env: cleanupEnv, jobLog: cleanupLog(lines => [...edit(lines), 'secret-bearing line: token=synthetic-secret-value']) })
    assert.notEqual(run.status, 0)
    assert.equal(run.evidence, null)
    assert.equal(run.testResult, null)
    assert.equal(run.summary, null)
    assert.deepEqual(Object.keys(run.files), [`${run.runDir}/failure-record.txt`])
    assert.equal(run.modes[`${run.runDir}/failure-record.txt`], 0o600)
    assert.doesNotMatch(run.failureRecord, /synthetic-secret-value|secret-bearing/)
    assert.doesNotMatch(run.stderr, /synthetic-secret-value/)
    assert.ok(cleanedUp(run.calls))
  })
}

test('cleanup-smoke: a failed Job keeps the stage, counts and fixture recovery lines only', () => {
  const log = [
    intentLine('desktop', 'P1'), ledgerLine('desktop', 'P1'), intentLine('desktop', 'P2'),
    '    Error: Live cleanup smoke failed at A4-policy-recheck-refusal; Live cleanup smoke ledger reconciliation failed for 1 run-owned fixture(s) (P2:unresolved); cleanup pending, diagnostics suppressed',
    '    at /app/e2e/live/cleanup-live.spec.ts:600:11',
    '    Authorization: Bearer synthetic-secret-value',
    '  1 failed',
  ].join('\n') + '\n'
  const run = runWrapper({ env: cleanupEnv, result: 'Failed', jobLog: log })
  assert.notEqual(run.status, 0)
  assert.equal(run.evidence, null)
  assert.match(run.stderr, /Live cleanup smoke failed at A4-policy-recheck-refusal/)
  assert.match(run.stderr, /cleanup pending/)
  const record = run.failureRecord.trim().split('\n')
  assert.deepEqual(record.filter(line => line.startsWith('UICLEANUP-')).map(line => line.replace(/run=[0-9]+-[0-9]+/, 'run=@RUN_ID@')), [intentLine('desktop', 'P1'), ledgerLine('desktop', 'P1'), intentLine('desktop', 'P2')])
  assert.ok(record.some(line => line.startsWith('Error: Live cleanup smoke failed at A4-policy-recheck-refusal')))
  assert.ok(record.includes('1 failed'))
  assert.doesNotMatch(run.failureRecord, /synthetic-secret-value|cleanup-live\.spec\.ts:600/)
  assert.doesNotMatch(run.stderr, /synthetic-secret-value/)
  assert.ok(cleanedUp(run.calls))
})

test('cleanup-smoke never reuses a run directory or overwrites an artifact', () => {
  assert.match(source, /mkdir -m 700 "\$RUN_DIR"/)
  assert.match(source, /set -o noclobber/)
  assert.match(source, /mv -T "\$RUN_DIR\/\.evidence\.json\.partial" "\$RUN_DIR\/evidence\.json"/)
  assert.ok(source.indexOf('revoke_admin_key\n  cleanup\n  [[ "$key_provisioned" == false ]]') < source.indexOf('.evidence.json.partial'), 'evidence follows verified revocation and cleanup')
  assert.doesNotMatch(source.slice(source.indexOf('if [[ "$LIVE_PROFILE" == "cleanup-smoke" ]]; then\n  cleanup_log'), source.indexOf('log_file="$OUTPUT_DIR/job.log"')), /job\.log/)
})

test('the wrapper exposes no grep, config or expected-pass override', () => {
  assert.doesNotMatch(source, /--grep|PLAYWRIGHT_GREP|EXPECTED_PASSES|LIVE_CONFIG=/)
  assert.match(source, /\['test', '--config', 'e2e\/config\/playwright\.live\.config\.ts'\]/)
})
