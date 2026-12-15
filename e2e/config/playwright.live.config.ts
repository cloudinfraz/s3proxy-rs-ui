import { defineConfig } from '@playwright/test'
import { env } from 'node:process'

env.PLAYWRIGHT_NO_COPY_PROMPT = '1'

const remoteBaseURL = env.UI_E2E_BASE_URL

/**
 * Allowlisted live profiles. `default` keeps the historical scope (UI068-LIVE and UI078-LIVE, plus UI077-LIVE only with
 * UI_E2E_BACKEND_COORDINATED=1). `cleanup-smoke` runs only e2e/live/cleanup-live.spec.ts. Anything else fails closed.
 */
const liveProfiles = ['default', 'cleanup-smoke'] as const
type LiveProfile = (typeof liveProfiles)[number]

function selectedProfile(): LiveProfile {
  const requested = env.UI_E2E_LIVE_PROFILE ?? 'default'
  const profile = liveProfiles.find(candidate => candidate === requested)
  if (!profile) throw new Error('Unknown UI_E2E_LIVE_PROFILE; allowed: default, cleanup-smoke')
  if (profile === 'cleanup-smoke' && env.UI_E2E_BACKEND_COORDINATED !== undefined) {
    throw new Error('UI_E2E_BACKEND_COORDINATED cannot be combined with the cleanup-smoke live profile')
  }
  return profile
}

const profile = selectedProfile()
const cleanupSpec = 'cleanup-live.spec.ts'

const scope = profile === 'cleanup-smoke'
  ? { testMatch: cleanupSpec, grep: /UICLEANUP-LIVE/, outputDir: '/tmp/s3proxy-ui-live-cleanup-results' }
  : { testIgnore: cleanupSpec, grep: env.UI_E2E_BACKEND_COORDINATED === '1' ? undefined : /UI068-LIVE|UI078-LIVE/, outputDir: '/tmp/s3proxy-ui-live-results' }

export default defineConfig({
  testDir: '../live',
  ...scope,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  preserveOutput: 'never',
  use: {
    baseURL: remoteBaseURL ?? 'http://127.0.0.1:4174',
    actionTimeout: 15_000,
    ignoreHTTPSErrors: remoteBaseURL?.startsWith('https://') ?? false,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  webServer: remoteBaseURL ? undefined : {
    command: 'npm run preview -- --port 4174 --strictPort',
    url: 'http://127.0.0.1:4174/admin/ui/login',
    reuseExistingServer: false,
  },
})
