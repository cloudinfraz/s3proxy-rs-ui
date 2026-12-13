import { expect, test } from '@playwright/test'
import { assertNoLeaks, formatObservedRequest, type StorageSnapshot, type LeakScanRecorder, type LeakSecrets } from './leak-scan'

// Detector mutation tests. They feed the leak detector (assertNoLeaks / formatObservedRequest, the same code
// browser-security.spec.ts uses) OFFLINE synthetic records carrying fixed marker strings. No page, browser,
// network or application is involved: this proves the detector recognizes each input category, not that an
// application leak was reproduced.
const secrets: LeakSecrets = {
  adminKey: 'MARKER-ADMIN-KEY',
  oneTimeSecret: 'MARKER-ONE-TIME-SECRET',
  accessKey: 'MARKER-ACCESS-KEY',
}
const base = 'https://synthetic.invalid'

type Snapshot = StorageSnapshot & { url: string }
const cleanSnapshot = (): Snapshot => ({ local: [], session: [], body: 'Overview', url: `${base}/admin/ui` })
const cleanRecorder = (): LeakScanRecorder => ({ consoleMessages: ['ready'], observedRequests: [] })

function request(url: string, body: unknown, method = 'POST') {
  return { url: () => url, method: () => method, postData: () => (body === undefined ? null : JSON.stringify(body)) }
}
function recorderWith(...requests: ReturnType<typeof request>[]): LeakScanRecorder {
  return { ...cleanRecorder(), observedRequests: requests.map(formatObservedRequest) }
}
const detected = (snapshot: Snapshot, recorder: LeakScanRecorder) => expect(() => assertNoLeaks(snapshot, () => snapshot.url, recorder, secrets)).toThrow()
const passes = (snapshot: Snapshot, recorder: LeakScanRecorder) => expect(() => assertNoLeaks(snapshot, () => snapshot.url, recorder, secrets)).not.toThrow()

test.describe('leak detector mutation tests (offline synthetic records)', () => {
  test('negative control: clean records pass', () => {
    passes(cleanSnapshot(), recorderWith(request(`${base}/admin/policies`, { name: 'p' })))
  })

  test('localStorage entries are detected', () => {
    detected({ ...cleanSnapshot(), local: ['anything'] }, cleanRecorder())
  })

  test('sessionStorage entries are detected', () => {
    detected({ ...cleanSnapshot(), session: ['anything'] }, cleanRecorder())
  })

  test('secrets in rendered body text are detected', () => {
    for (const secret of [secrets.adminKey, secrets.oneTimeSecret]) detected({ ...cleanSnapshot(), body: `x ${secret} y` }, cleanRecorder())
  })

  test('secrets in the page URL are detected', () => {
    for (const secret of [secrets.accessKey, secrets.oneTimeSecret]) detected({ ...cleanSnapshot(), url: `${base}/admin/ui?k=${secret}` }, cleanRecorder())
  })

  test('secrets in console output are detected', () => {
    for (const secret of Object.values(secrets)) detected(cleanSnapshot(), { ...cleanRecorder(), consoleMessages: [`debug ${secret}`] })
  })

  test('secrets in a request URL are detected', () => {
    for (const secret of Object.values(secrets)) detected(cleanSnapshot(), recorderWith(request(`${base}/admin/policies?s=${secret}`, undefined, 'GET')))
  })

  test('secrets in a request body are detected', () => {
    for (const secret of Object.values(secrets)) detected(cleanSnapshot(), recorderWith(request(`${base}/admin/policies`, { field: secret })))
  })

  test('login api_key field alone is exempt', () => {
    passes(cleanSnapshot(), recorderWith(request(`${base}/admin/session/login`, { api_key: secrets.adminKey })))
  })

  test('the login secret anywhere else is detected', () => {
    detected(cleanSnapshot(), recorderWith(request(`${base}/admin/session/login`, { api_key: secrets.adminKey, note: secrets.adminKey })))
    detected(cleanSnapshot(), recorderWith(request(`${base}/admin/session/login?api_key=${secrets.adminKey}`, { api_key: secrets.adminKey })))
    detected(cleanSnapshot(), recorderWith(request(`${base}/admin/other`, { api_key: secrets.adminKey })))
    detected(cleanSnapshot(), { ...cleanRecorder(), consoleMessages: [secrets.adminKey] })
    detected({ ...cleanSnapshot(), body: secrets.adminKey }, recorderWith(request(`${base}/admin/session/login`, { api_key: secrets.adminKey })))
  })
})
