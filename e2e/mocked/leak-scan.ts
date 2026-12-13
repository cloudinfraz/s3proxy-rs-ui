import { expect, type Page, type Request } from '@playwright/test'

/** Everything the browser-security leak scan observes during a run. */
export interface LeakScanRecorder {
  consoleMessages: string[]
  observedRequests: string[]
}

export interface StorageSnapshot {
  local: string[]
  session: string[]
  body: string | null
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

export interface LeakSecrets {
  /** Must not appear in rendered body text or recorded console/request output. */
  adminKey: string
  /** One-time secret: also must not appear in the URL. */
  oneTimeSecret: string
  /** Generated access key: must not appear in the URL or recorded output. */
  accessKey: string
}

/**
 * The scan's assertions, in the original order. `currentUrl` is a getter so the page URL is read at the same two
 * points as before (after the storage/body assertions, once per URL assertion). Throws (via expect) on any leak.
 */
export function assertNoLeaks(storage: StorageSnapshot, currentUrl: () => string, recorder: LeakScanRecorder, secrets: LeakSecrets): void {
  expect(storage.local).toEqual([])
  expect(storage.session).toEqual([])
  expect(storage.body).not.toContain(secrets.adminKey)
  expect(storage.body).not.toContain(secrets.oneTimeSecret)
  expect(currentUrl()).not.toContain(secrets.accessKey)
  expect(currentUrl()).not.toContain(secrets.oneTimeSecret)
  const observedOutput = JSON.stringify({ consoleMessages: recorder.consoleMessages, observedRequests: recorder.observedRequests })
  expect(observedOutput).not.toContain(secrets.adminKey)
  expect(observedOutput).not.toContain(secrets.accessKey)
  expect(observedOutput).not.toContain(secrets.oneTimeSecret)
}
