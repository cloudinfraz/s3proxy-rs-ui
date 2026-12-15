// Behavioral tests for scripts/deploy/test-ui-aks-live-job.sh with a stubbed kubectl.
// Nothing here contacts a cluster: kubectl is replaced by a local script on PATH that
// records every invocation and answers from fixed synthetic values.
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'

const script = new URL('./test-ui-aks-live-job.sh', import.meta.url).pathname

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
  *" logs "*) cat "$FAKE_DIR/job-log.txt"; exit 0 ;;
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

const defaultTitles = ['desktop', 'mobile'].flatMap(viewport => [
  `  ✓  1 [chromium] › control-live.spec.ts:111:5 › ${viewport} › UI068-LIVE real login, contract reads, validation errors and logout (2.0s)`,
  `  ✓  2 [chromium] › control-live.spec.ts:418:5 › ${viewport} › UI078-LIVE admin key create, disable, enable and delete reach the backend (2.0s)`,
])

/** A synthetic list-reporter log for the default profile, with the given summary lines. */
const defaultLog = (...summary) => ['Running 4 tests using 1 worker', ...defaultTitles, ...summary].join('\n') + '\n'

/**
 * Runs the wrapper with a stubbed kubectl. `jobLog` is what `kubectl logs` returns.
 * Returns the exit status, stderr, every recorded kubectl call, every applied manifest, and the output files.
 */
function runWrapper({ env = {}, jobLog = defaultLog('  4 passed (8.0s)'), result = 'Complete' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ui-live-job-stub-'))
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
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        HOME: dir,
        FAKE_DIR: dir,
        FAKE_CONTEXT: 'synthetic-context',
        FAKE_UID: 'synthetic-uid',
        FAKE_RESULT: result,
        OUTPUT_DIR: out,
        ...approvedEnv,
        ...env,
      },
    })
    const calls = existsSync(join(dir, 'calls.log')) ? readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean) : []
    const manifests = readdirSync(dir).filter(name => name.startsWith('manifest-')).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0])).map(name => readFileSync(join(dir, name), 'utf8'))
    const evidence = existsSync(join(out, 'evidence.json')) ? JSON.parse(readFileSync(join(out, 'evidence.json'), 'utf8')) : null
    return { status: run.status, stderr: run.stderr, stdout: run.stdout, calls, manifests, evidence }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const testJobManifest = manifests => manifests.find(manifest => /app\.kubernetes\.io\/component: ui-live-test\n/.test(manifest)) ?? ''
const revoked = calls => calls.some(call => / delete job s3proxy-ui-live-revoke-/.test(call))
const cleanedUp = calls => calls.some(call => / delete secret s3proxy-ui-live-key-/.test(call)) && calls.some(call => / delete secret s3proxy-ui-live-tls-/.test(call))

test('default gate: exactly four passes of UI068-LIVE and UI078-LIVE succeed and clean up', () => {
  const run = runWrapper()
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(run.evidence && { result: run.evidence.result, image: run.evidence.image }, { result: 'passed', image: approvedEnv.LIVE_TEST_IMAGE })
  const job = testJobManifest(run.manifests)
  assert.match(job, /spawn\('\.\/node_modules\/\.bin\/playwright', \['test', '--config', 'e2e\/config\/playwright\.live\.config\.ts'/)
  assert.doesNotMatch(job, /UI_E2E_BACKEND_COORDINATED/)
  assert.ok(revoked(run.calls), 'the temporary key is revoked')
  assert.ok(cleanedUp(run.calls), 'run-owned Secrets are deleted')
})

for (const [label, summary] of [
  ['three passes', ['  3 passed (8.0s)']],
  ['five passes', ['  5 passed (8.0s)']],
  ['six passes (backend-coordinated count)', ['  6 passed (8.0s)']],
  ['four passes with a skip', ['  1 skipped', '  4 passed (8.0s)']],
  ['four passes with a failure', ['  1 failed', '  4 passed (8.0s)']],
  ['no pass summary', []],
]) {
  test(`default gate rejects ${label} and still cleans up`, () => {
    const run = runWrapper({ jobLog: defaultLog(...summary) })
    assert.notEqual(run.status, 0)
    assert.equal(run.evidence, null, 'no evidence is written for a rejected run')
    assert.ok(cleanedUp(run.calls), 'run-owned Secrets are deleted by the exit trap')
  })
}

test('a failed test Job is rejected without evidence and still cleans up', () => {
  const run = runWrapper({ result: 'Failed', jobLog: defaultLog('  1 failed') })
  assert.notEqual(run.status, 0)
  assert.equal(run.evidence, null)
  assert.match(run.stderr, /sensitive diagnostics suppressed/)
  assert.ok(cleanedUp(run.calls))
})

test('missing approval stops before any kubectl call', () => {
  const run = runWrapper({ env: { UI_LIVE_TEST_APPROVAL: '' } })
  assert.equal(run.status, 1)
  assert.deepEqual(run.calls, [])
})

test('mutable live-test image stops before any cluster mutation', () => {
  const run = runWrapper({ env: { LIVE_TEST_IMAGE: 'fakeacr.azurecr.io/s3proxy-ui-live-test:latest' } })
  assert.notEqual(run.status, 0)
  assert.equal(run.manifests.length, 0)
})
