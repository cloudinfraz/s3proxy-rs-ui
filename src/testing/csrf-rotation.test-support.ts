// Synthetic mocked server for the CSRF-recovery tests. It behaves like the real backend in the one way that
// matters here: every GET of the session endpoint rotates the browser CSRF token, so a token held before a
// second reader looked is stale and its next mutating request is refused before any handler runs.
// Synthetic values only; never real tokens.

export const csrfRejectionXml = '<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>Invalid CSRF token</Message><RequestId>synthetic</RequestId></Error>'
export const otherForbiddenXml = '<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>Access Denied</Message><RequestId>synthetic</RequestId></Error>'

export type LoggedRequest = { method: string; path: string; token: string | null; body: string | null; contentType: string | null }

export class RotatingSessionServer {
  private rotations = 0
  /** The token the server accepts right now. */
  current = 'csrf-0'
  readonly log: LoggedRequest[] = []
  /** Delay, in ms, before the session answers (lets tests overlap requests). */
  sessionDelay = 0
  /** Overrides for mutating requests: return a Response to replace normal handling (after the CSRF check). */
  mutationHandler: ((request: LoggedRequest) => Response | undefined) | null = null
  /** Forces every mutation to be refused with this response, regardless of token. */
  forceRefusal: (() => Response) | null = null
  /** Routes other than the session and mutations; return undefined for an unexpected path. */
  readRoute: ((request: LoggedRequest) => Response | undefined) | null = null
  sessionExpired = false

  /** Another tab reads the session: the server rotates the token and the first tab's copy goes stale. */
  rotateFromOtherTab() { this.rotations += 1; this.current = `csrf-${this.rotations}` }

  count(method: string, pathPrefix = '') { return this.log.filter(entry => entry.method === method && entry.path.startsWith(pathPrefix)).length }
  mutations() { return this.log.filter(entry => entry.method !== 'GET') }
  sessionReads() { return this.log.filter(entry => entry.method === 'GET' && entry.path === '/admin/session') }

  readonly fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost')
    const method = (init.method ?? 'GET').toUpperCase()
    const token = new Headers(init.headers).get('x-csrf-token')
    const entry: LoggedRequest = { method, path: url.pathname + url.search, token, body: typeof init.body === 'string' ? init.body : null, contentType: new Headers(init.headers).get('content-type') }
    this.log.push(entry)
    if (method === 'GET' && url.pathname === '/admin/session') {
      if (this.sessionDelay) await new Promise(resolve => setTimeout(resolve, this.sessionDelay))
      if (this.sessionExpired) return new Response('<Error><Code>AccessDenied</Code><Message>Session expired</Message></Error>', { status: 403, headers: { 'content-type': 'application/xml' } })
      this.rotateFromOtherTab()
      return json({ authenticated: true, csrf_token: this.current, expires_at: '2099-01-01T00:00:00Z' })
    }
    if (method === 'GET') return this.readRoute?.(entry) ?? json({ message: 'unexpected' }, 404)
    if (this.forceRefusal) return this.forceRefusal()
    if (token !== this.current) return new Response(csrfRejectionXml, { status: 403, headers: { 'content-type': 'application/xml' } })
    return this.mutationHandler?.(entry) ?? new Response(null, { status: 204 })
  }
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}
