import { expect, type Page, type Request } from '@playwright/test'

/** Everything the browser-security leak scan observes during a run. */
export interface LeakScanRecorder {
  consoleMessages: string[]
  observedRequests: string[]
}

export interface BrowserSnapshot {
  local: string[]
  session: string[]
  body: string | null
  url: string
}

/** Records every console message and every request (method, URL, body), exempting only the login api_key field. */
export function recordLeakScan(page: Page): LeakScanRecorder {
  const recorder: LeakScanRecorder = { consoleMessages: [], observedRequests: [] }
  page.on('console', message => recorder.consoleMessages.push(message.text()))
  page.on('request', request => recorder.observedRequests.push(formatObservedRequest(request)))
  return recorder
}

export function formatObservedRequest(request: Pick<Request, 'url' | 'method' | 'postData'>): string {
  const url = new URL(request.url())
  let body = request.postData() ?? ''
  // The login request must carry the admin key in its api_key field; exempt only that field.
  if (url.pathname === '/admin/session/login') {
    const parsed = JSON.parse(body) as Record<string, unknown>
    delete parsed.api_key
    body = JSON.stringify(parsed)
  }
  return `${request.method()} ${request.url()}\n${body}`
}

export async function snapshotBrowser(page: Page): Promise<BrowserSnapshot> {
  const storage = await page.evaluate(() => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
    body: document.body.textContent,
  }))
  return { ...storage, url: page.url() }
}

export interface LeakSecrets {
  /** Must not appear in rendered body text or recorded console/request output. */
  adminKey: string
  /** One-time secret: also must not appear in the URL. */
  oneTimeSecret: string
  /** Generated access key: must not appear in the URL or recorded output. */
  accessKey: string
}

/** The scan's assertions. Throws (via expect) when any covered surface contains a secret. */
export function assertNoLeaks(snapshot: BrowserSnapshot, recorder: LeakScanRecorder, secrets: LeakSecrets): void {
  expect(snapshot.local).toEqual([])
  expect(snapshot.session).toEqual([])
  expect(snapshot.body).not.toContain(secrets.adminKey)
  expect(snapshot.body).not.toContain(secrets.oneTimeSecret)
  expect(snapshot.url).not.toContain(secrets.accessKey)
  expect(snapshot.url).not.toContain(secrets.oneTimeSecret)
  const observedOutput = JSON.stringify({ consoleMessages: recorder.consoleMessages, observedRequests: recorder.observedRequests })
  expect(observedOutput).not.toContain(secrets.adminKey)
  expect(observedOutput).not.toContain(secrets.accessKey)
  expect(observedOutput).not.toContain(secrets.oneTimeSecret)
}
