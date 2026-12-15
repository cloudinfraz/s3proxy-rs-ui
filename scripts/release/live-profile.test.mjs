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
