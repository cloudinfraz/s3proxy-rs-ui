import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('../../', import.meta.url).pathname
const dockerfile = readFileSync(join(root, 'Dockerfile'), 'utf8')
const image = /ARG UI_RUNTIME_IMAGE="([^"]+)"/.exec(dockerfile)?.[1]
assert.ok(image, 'Dockerfile must pin UI_RUNTIME_IMAGE')

const suffix = `${process.pid}-${Date.now()}`
const network = `ui-probe-net-${suffix}`
const backend = `ui-probe-backend-${suffix}`
const ui = `ui-probe-ui-${suffix}`
let dir
let uiIp

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const quiet = (...args) => { try { docker(...args) } catch { /* best-effort cleanup */ } }

// Returns the HTTP status and body from inside the network, so no host ports are involved.
function get(path) {
  const out = docker('run', '--rm', '--network', network, 'alpine:latest', 'sh', '-c',
    `wget -q -T 6 -S -O - http://${uiIp}:8080${path} 2>&1 || true`)
  const status = /HTTP\/1\.\d (\d{3})/.exec(out)?.[1]
  return { status: Number(status), body: out }
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'ui-probe-'))
  mkdirSync(join(dir, 'html'))
  writeFileSync(join(dir, 'html', 'index.html'), '<!doctype html>')
  chmodSync(dir, 0o755)
  writeFileSync(join(dir, 'backend.conf'), `server {
  listen 8081;
  location = /health { default_type application/json; return 200 '{"status":"healthy","version":"backend-version-marker"}'; }
}
`)
  docker('network', 'create', network)
  docker('run', '-d', '--name', backend, '--network', network, '--network-alias', 's3proxy-control',
    '-v', `${join(dir, 'backend.conf')}:/etc/nginx/conf.d/default.conf:ro`, image)
  docker('run', '-d', '--name', ui, '--network', network,
    '-v', `${join(root, 'nginx.conf')}:/etc/nginx/conf.d/default.conf:ro`,
    '-v', `${join(dir, 'html')}:/usr/share/nginx/html:ro`, image)
  uiIp = docker('inspect', '-f', `{{(index .NetworkSettings.Networks "${network}").IPAddress}}`, ui)
  for (let i = 0; i < 30; i += 1) {
    if (get('/healthz').status === 200) return
  }
  throw new Error('UI nginx did not start')
})

after(() => {
  quiet('rm', '-f', ui, backend)
  quiet('network', 'rm', network)
  if (dir) rmSync(dir, { recursive: true, force: true })
})

test('with a healthy backend, readiness and liveness both succeed', () => {
  assert.equal(get('/healthz').status, 200)
  const ready = get('/health')
  assert.equal(ready.status, 200)
  assert.match(ready.body, /"status":"healthy"/)
  assert.doesNotMatch(ready.body, /backend-version-marker/, 'backend health body must not be proxied to clients')
})

test('with healthy Nginx and an unavailable backend, readiness fails while liveness stays successful', () => {
  docker('stop', '-t', '1', backend)
  const ready = get('/health')
  assert.equal(ready.status, 503)
  assert.doesNotMatch(ready.body, /"status":"healthy"/)
  assert.equal(get('/healthz').status, 200)
  assert.equal(get('/admin/ui/').status, 200, 'static UI is still served')
})

test('readiness recovers once the backend returns', () => {
  docker('start', backend)
  let status
  for (let i = 0; i < 20 && status !== 200; i += 1) status = get('/health').status
  assert.equal(status, 200)
})

test('Kubernetes probes avoid restart loops during backend-only outages', () => {
  const manifest = readFileSync(join(root, 'deploy/k8s/ui/deployment.yaml'), 'utf8')
  const probe = (name) => new RegExp(`${name}:\\n\\s+httpGet: \\{path: (\\S+), port: http\\}`).exec(manifest)?.[1]
  assert.equal(probe('startupProbe'), '/healthz')
  assert.equal(probe('readinessProbe'), '/health')
  assert.equal(probe('livenessProbe'), '/healthz')
})

test('nginx readiness subrequest forwards no client credentials or body', () => {
  const conf = readFileSync(join(root, 'nginx.conf'), 'utf8')
  const block = /location = \/_backend_health \{[^}]*\}/.exec(conf)?.[0]
  assert.ok(block, 'internal backend health location exists')
  assert.match(block, /\binternal;/)
  assert.match(block, /proxy_pass http:\/\/s3proxy-control:8081\/health;/)
  assert.match(block, /proxy_pass_request_body off;/)
  assert.match(block, /proxy_set_header Cookie "";/)
  assert.match(block, /proxy_set_header Authorization "";/)
})
