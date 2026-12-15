// Live profile selection and the cleanup-smoke manifest gate of scripts/deploy/test-ui-aks-live-job.sh.
// kubectl is a local stub on PATH (no cluster is contacted); `kubectl logs` returns a synthetic list-reporter log in
// which @RUN_ID@ is replaced by the run id the wrapper generated for its Job.
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'

const script = new URL('./test-ui-aks-live-job.sh', import.meta.url).pathname
const source = readFileSync(script, 'utf8')
const spec = readFileSync(new URL('../../e2e/live/cleanup-live.spec.ts', import.meta.url), 'utf8')

const fakeKubectl = `#!/usr/bin/env bash
set -u
printf '%s\\n' "$*" >>"$FAKE_DIR/calls.log"
args=" $* "
case "$args" in
  *" apply -f - "*)
    count=$(ls "$FAKE_DIR"/manifest-*.yaml 2>/dev/null | wc -l)
    cat >"$FAKE_DIR/manifest-$count.yaml"
    exit 0 ;;
  *" config current-context "*) echo "$FAKE_CONTEXT"; exit 0 ;;
  *" get namespace kube-system "*) echo "$FAKE_UID"; exit 0 ;;
  *" auth can-i "*) echo yes; exit 0 ;;
  *" get secret "*) echo '{"data":{"APP_MIGRATOR_DATABASE__URL":"c3ludGhldGlj"}}'; exit 0 ;;
  *" get deployment "*) echo "fakeacr.azurecr.io/s3proxy-control@sha256:${'b'.repeat(64)}"; exit 0 ;;
  *" get jobs -l "*) exit 0 ;;
  *" create secret tls "*) echo 'kind: Secret'; exit 0 ;;
  *" wait "*) exit 0 ;;
  *" --ignore-not-found -o name "*) exit 0 ;;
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

function runWrapper({ env = {}, jobLog, result = 'Complete' }) {
  const dir = mkdtempSync(join(tmpdir(), 'ui-live-profile-stub-'))
  try {
    const bin = join(dir, 'bin')
    const out = join(dir, 'out')
    spawnSync('mkdir', ['-p', bin, out])
    writeFileSync(join(bin, 'kubectl'), fakeKubectl)
    chmodSync(join(bin, 'kubectl'), 0o755)
    writeFileSync(join(dir, 'job-log.txt'), jobLog)
    const run = spawnSync('bash', [script], {
      encoding: 'utf8',
      timeout: 60_000,
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir, FAKE_DIR: dir, FAKE_CONTEXT: 'synthetic-context', FAKE_UID: 'synthetic-uid', FAKE_RESULT: result, OUTPUT_DIR: out, ...approvedEnv, ...env },
    })
    const calls = existsSync(join(dir, 'calls.log')) ? readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean) : []
    const manifests = readdirSync(dir).filter(name => name.startsWith('manifest-')).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0])).map(name => readFileSync(join(dir, name), 'utf8'))
    const read = name => existsSync(join(out, name)) ? readFileSync(join(out, name), 'utf8') : null
    const mode = name => existsSync(join(out, name)) ? statSync(join(out, name)).mode & 0o777 : null
    return { status: run.status, stderr: run.stderr, calls, manifests, evidence: read('evidence.json') && JSON.parse(read('evidence.json')), summary: read('cleanup-summary.txt'), jobLog: read('job.log'), jobLogMode: mode('job.log') }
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

const title = viewport => `  ✓  1 cleanup-live.spec.ts:265:5 › ${viewport} › UICLEANUP-LIVE policy and identity cleanup, create and single delete on run-owned fixtures (40.0s)`
const markerLine = (viewport, step, run = '@RUN_ID@') => `UICLEANUP-LIVE run=${run} profile=cleanup-smoke viewport=${viewport} step=${step} result=passed`
const metricLine = viewport => `UICLEANUP-METRIC run=@RUN_ID@ viewport=${viewport} policy_run_requests=6 policy_run_ms=900 identity_review_requests=4 identity_run_ms=700 max_review_bytes=383`

/** A synthetic passing cleanup-smoke log; `edit` rewrites its lines to build the rejection cases. */
function cleanupLog(edit = lines => lines) {
  const lines = ['Running 2 tests using 1 worker', '']
  for (const viewport of ['desktop', 'mobile']) {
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

test('the wrapper and the spec declare the same fixed cleanup step manifest', () => {
  assert.ok(specSteps.length >= 20)
  assert.deepEqual(wrapperSteps, specSteps)
  assert.equal(new Set(specSteps).size, specSteps.length, 'step ids are unique')
  assert.match(source, /CLEANUP_VIEWPORTS=\(desktop mobile\)/)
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

test('profile validation precedes the exit trap and every cluster command in the source', () => {
  const validation = source.indexOf('case "$LIVE_PROFILE" in')
  assert.ok(validation > 0)
  for (const marker of ['trap cleanup_on_exit EXIT', 'kubectl config current-context', 'kube auth can-i', 'openssl req']) {
    assert.ok(validation < source.indexOf(marker), `profile validation must precede ${marker}`)
  }
})

test('the default profile is forwarded explicitly and keeps its exact four-pass gate', () => {
  const run = runWrapper({ jobLog: defaultLog })
  assert.equal(run.status, 0, run.stderr)
  const job = testJob(run.manifests)
  assert.match(job, /- \{name: UI_E2E_LIVE_PROFILE, value: "default"\}/)
  assert.match(job, /- \{name: UI_E2E_RUN_ID, value: "[0-9]+-[0-9]+"\}/)
  assert.doesNotMatch(job, /UI_E2E_BACKEND_COORDINATED/)
  assert.deepEqual(run.evidence, { schema_version: 1, image: approvedEnv.LIVE_TEST_IMAGE, context: 'synthetic-context', result: 'passed' })
  assert.equal(run.summary, null)
})

test('the default profile rejects a log that contains cleanup-smoke results', () => {
  const run = runWrapper({ jobLog: defaultLog.replace('  4 passed', `${markerLine('desktop', 'PRE-isolation')}\n  4 passed`) })
  assert.notEqual(run.status, 0)
  assert.equal(run.evidence, null)
  assert.ok(cleanedUp(run.calls))
})

test('cleanup-smoke: the exact manifest on both viewports passes with an allowlisted summary only', () => {
  const run = runWrapper({ env: cleanupEnv, jobLog: cleanupLog() })
  assert.equal(run.status, 0, run.stderr)
  const job = testJob(run.manifests)
  assert.match(job, /- \{name: UI_E2E_LIVE_PROFILE, value: "cleanup-smoke"\}/)
  assert.doesNotMatch(job, /UI_E2E_BACKEND_COORDINATED/)
  assert.match(job, /activeDeadlineSeconds: 600/)
  assert.equal(run.evidence.profile, 'cleanup-smoke')
  assert.equal(run.evidence.result, 'passed')
  assert.equal(run.evidence.steps, specSteps.length * 2)
  assert.match(run.evidence.run_id, /^[0-9]+-[0-9]+$/)
  const lines = run.summary.trim().split('\n')
  assert.equal(lines.length, specSteps.length * 2 + 2)
  assert.ok(lines.every(line => /^UICLEANUP-(LIVE|METRIC) run=[0-9]+-[0-9]+ /.test(line)))
  assert.equal(run.jobLog, null, 'the raw log is removed after the allowlisted summary is extracted')
  assert.ok(run.calls.some(call => / delete job s3proxy-ui-live-revoke-/.test(call)), 'the temporary key is revoked')
  assert.ok(cleanedUp(run.calls))
})

const rejections = [
  ['the default four-pass count', lines => lines.map(line => line.replace('2 passed', '4 passed'))],
  ['a skipped test', lines => [...lines, '  1 skipped']],
  ['a flaky test', lines => [...lines, '  1 flaky']],
  ['an interrupted test', lines => [...lines, '  1 interrupted']],
  ['a missing step', lines => lines.filter(line => line !== markerLine('mobile', 'A6-identity-stale-review'))],
  ['a missing cleanup reconciliation', lines => lines.filter(line => line !== markerLine('desktop', 'CLEANUP-ledger-reconciled'))],
  ['a duplicated step', lines => [...lines, markerLine('desktop', 'A3-policy-reviewed-delete')]],
  ['a step with a foreign id', lines => lines.map(line => line === markerLine('desktop', 'A3-policy-reviewed-delete') ? markerLine('desktop', 'A3-policy-bulk-delete') : line)],
  ['a step from another run', lines => lines.map(line => line === markerLine('mobile', 'A1-policy-page-scope') ? markerLine('mobile', 'A1-policy-page-scope', '1-1') : line)],
  ['a step from another viewport', lines => lines.map(line => line === markerLine('mobile', 'SENTINELS-unchanged') ? line.replace('viewport=mobile', 'viewport=tablet') : line)],
  ['a missing viewport title', lines => lines.filter(line => line !== title('mobile'))],
  ['a missing metric line', lines => lines.filter(line => line !== metricLine('desktop'))],
  ['an unrecognized cleanup line', lines => [...lines, 'UICLEANUP-LIVE note']],
  ['a mixed default test', lines => [...lines, '  ✓  3 control-live.spec.ts:111:5 › desktop › UI068-LIVE real login, contract reads, validation errors and logout (2.0s)']],
  ['a backend-coordinated test', lines => [...lines, '  ✓  3 control-live.spec.ts:194:5 › desktop › UI077-LIVE UI policy changes reach the S3 authorization data plane (2.0s)']],
  ['no markers at all (an image without the cleanup profile)', () => defaultLog.trim().split('\n').map(line => line.replace('4 passed', '2 passed'))],
]
for (const [label, edit] of rejections) {
  test(`cleanup-smoke rejects ${label}, writes no evidence and still cleans up`, () => {
    const run = runWrapper({ env: cleanupEnv, jobLog: cleanupLog(edit) })
    assert.notEqual(run.status, 0)
    assert.equal(run.evidence, null)
    assert.equal(run.summary, null)
    assert.equal(run.jobLogMode, 0o600, 'the retained raw log is readable only by the operator')
    assert.ok(cleanedUp(run.calls))
  })
}

test('cleanup-smoke: a failed Job is rejected and still cleans up', () => {
  const run = runWrapper({ env: cleanupEnv, result: 'Failed', jobLog: 'Error: Live cleanup smoke failed at A4-policy-recheck-refusal; diagnostics suppressed\n  1 failed\n' })
  assert.notEqual(run.status, 0)
  assert.equal(run.evidence, null)
  assert.match(run.stderr, /Live cleanup smoke failed at A4-policy-recheck-refusal/)
  assert.ok(cleanedUp(run.calls))
})

test('the wrapper exposes no grep, config or expected-pass override', () => {
  assert.doesNotMatch(source, /--grep|PLAYWRIGHT_GREP|EXPECTED_PASSES|LIVE_CONFIG=/)
  assert.match(source, /\['test', '--config', 'e2e\/config\/playwright\.live\.config\.ts'\]/)
})
