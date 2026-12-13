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
const healthy = `default_type application/json; return 200 '{"status":"healthy","version":"backend-version-marker"}';`
let uiIp

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const backendConfig = (location) => `server {
  listen 8081;
  location = /health { ${location} }
}
`
let backendConfPath
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
// PIDs of backend workers that accept connections. Draining workers retitle themselves
// "worker process is shutting down" before closing their listening sockets.
const acceptingWorkers = () => docker('exec', backend, 'ps', '-o', 'pid,args').split('\n')
  .map((line) => /^\s*(\d+)\s+nginx: worker process$/.exec(line)?.[1]).filter(Boolean)
function waitForWorkers(ready, what) {
  for (const end = Date.now() + 15000; Date.now() < end; pause(50)) {
    const workers = acceptingWorkers()
    if (workers.length > 0 && ready(workers)) return
  }
  throw new Error(`backend nginx ${what}`)
}
function setBackend(location) {
  writeFileSync(backendConfPath, backendConfig(location)) // in place: keeps the bind-mounted inode
  const previous = new Set(acceptingWorkers())
  docker('exec', backend, 'nginx', '-s', 'reload')
  // `nginx -s reload` only signals the master: until every previous worker stops accepting,
  // the next probe can still be answered by the previous backend configuration.
  waitForWorkers((workers) => workers.every((pid) => !previous.has(pid)), 'did not reload')
}
const quiet = (...args) => { try { docker(...args) } catch { /* best-effort cleanup */ } }

// Returns the HTTP status and body from inside the network, so no host ports are involved.
function get(path, deadline = 8) {
  const out = docker('run', '--rm', '--network', network, '--entrypoint', 'sh', image, '-c',
    `curl -s -i --max-time ${deadline} http://${uiIp}:8080${path} || true`)
  const status = /^HTTP\/1\.\d (\d{3})/.exec(out)?.[1]
  return { status: Number(status), body: out, headers: out.toLowerCase() }
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'ui-probe-'))
  mkdirSync(join(dir, 'html'))
  writeFileSync(join(dir, 'html', 'index.html'), '<!doctype html>')
  chmodSync(dir, 0o755)
  backendConfPath = join(dir, 'backend.conf')
  writeFileSync(backendConfPath, backendConfig(healthy))
  docker('network', 'create', network)
  docker('run', '-d', '--name', backend, '--network', network, '--network-alias', 's3proxy-control',
    '-v', `${join(dir, 'backend.conf')}:/etc/nginx/conf.d/default.conf:ro`, image)
  waitForWorkers(() => true, 'did not start')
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

const upstreamCases = [
  ['201', "return 201 'backend-body-marker';"],
  ['204', 'return 204;'],
  ['301', "return 301 /elsewhere;"],
  ['401', `add_header WWW-Authenticate 'Basic realm="backend-realm"' always; add_header Set-Cookie 'backend=cookie' always; return 401 'backend-body-marker';`],
  ['403', "return 403 'backend-body-marker';"],
  ['404', "return 404 'backend-body-marker';"],
  ['500', "return 500 'backend-body-marker';"],
  ['503', "return 503 'backend-body-marker';"],
]
for (const [code, location] of upstreamCases) {
  test(`readiness fails (503) when the backend answers ${code}; liveness is unaffected`, () => {
    setBackend(location)
    const ready = get('/health')
    assert.equal(ready.status, 503)
    assert.match(ready.body, /"status":"unavailable"/)
    assert.doesNotMatch(ready.body, /backend-body-marker|backend-realm|www-authenticate|backend=cookie|set-cookie/i,
      'no upstream body, auth challenge or cookie may reach the client')
    assert.equal(get('/healthz').status, 200)
  })
}

test('a slow backend is bounded by the probe deadline, not by Nginx idle timeouts', () => {
  // Nginx connect/read timeouts are per-read idle limits, not a total deadline. A drip-fed
  // response is therefore cut off by the kubelet probe timeoutSeconds, simulated by `timeout`.
  setBackend(`limit_rate 1; limit_rate_after 0; default_type text/plain; return 200 '${'x'.repeat(200)}';`)
  const ready = get('/health', 4)
  assert.notEqual(ready.status, 200)
  assert.equal(get('/healthz').status, 200)
  setBackend(healthy)
  assert.equal(get('/health').status, 200)
})

test('Kubernetes probes avoid restart loops during backend-only outages', () => {
  const manifest = readFileSync(join(root, 'deploy/k8s/ui/deployment.yaml'), 'utf8')
  const probe = (name) => new RegExp(`${name}:\\n\\s+httpGet: \\{path: (\\S+), port: http\\}`).exec(manifest)?.[1]
  assert.equal(probe('startupProbe'), '/healthz')
  assert.equal(probe('readinessProbe'), '/health')
  assert.equal(probe('livenessProbe'), '/healthz')
  const timeout = (name) => Number(new RegExp(`${name}:[\\s\\S]*?timeoutSeconds: (\\d+)`).exec(manifest)?.[1])
  const nginx = readFileSync(join(root, 'nginx.conf'), 'utf8')
  const idle = Math.max(...[...nginx.matchAll(/proxy_(?:connect|read)_timeout (\d+)s/g)].map((m) => Number(m[1])))
  // Nginx timeouts are per-operation, so the kubelet timeout is the only total deadline.
  assert.ok(timeout('readinessProbe') >= idle, 'probe timeoutSeconds must cover one Nginx idle timeout')
  assert.ok(timeout('readinessProbe') <= 3, 'readiness total deadline stays short')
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
