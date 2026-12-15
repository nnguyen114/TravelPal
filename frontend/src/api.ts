export type User = { id: string; email: string; displayName: string }
type Session = { accessToken: string; user: User }

let accessToken: string | null = null
let userId: string | null = null // who this tab is signed in as; a refresh for anyone else means the shared cookie changed hands
let generation = 0 // bumped whenever this tab's session changes hands, so in-flight work can tell it is stale
let refreshing: Promise<Session | null> | null = null

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** `bearer: false` for refresh/logout: an expired access token would be rejected before the cookie is even read. */
async function send(path: string, init: RequestInit = {}, bearer = true): Promise<Response> {
  const headers = new Headers(init.headers)
  if (accessToken && bearer) headers.set('Authorization', `Bearer ${accessToken}`)
  // A FormData body (a file upload) gets its multipart Content-Type, with the boundary, from the browser.
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  return fetch(path, { ...init, headers, credentials: 'same-origin' })
}

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new ApiError(res.status, body?.detail ?? `Request failed (${res.status})`)
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}

const readXsrf = () => document.cookie.split('; ').find((c) => c.startsWith('XSRF-TOKEN='))?.slice('XSRF-TOKEN='.length)

/**
 * The two calls that act on the session cookie alone (refresh, logout) must echo the CSRF token, which only this
 * site can read from its XSRF-TOKEN cookie. The first time, ask the server to set that cookie.
 */
async function csrfHeader(refetch = false, signal?: AbortSignal): Promise<Record<string, string>> {
  if (refetch || !readXsrf()) await fetch('/api/auth/csrf', { credentials: 'same-origin', signal }).catch(() => undefined)
  const token = readXsrf()
  return token ? { 'X-XSRF-TOKEN': decodeURIComponent(token) } : {}
}

/** POSTs a cookie-only call; a 403 means a stale CSRF cookie, so fetch a fresh one and retry once. */
async function postWithCsrf(path: string, signal?: AbortSignal): Promise<Response> {
  const res = await send(path, { method: 'POST', headers: await csrfHeader(false, signal), signal }, false)
  return res.status === 403 ? send(path, { method: 'POST', headers: await csrfHeader(true, signal), signal }, false) : res
}

/** Trades the HttpOnly refresh cookie for a new access token. Concurrent callers share one request. */
export function refreshSession(): Promise<Session | null> {
  // The lock makes tabs take turns, so each one sends the cookie the previous tab just rotated (no replay).
  const post = () => postWithCsrf('/api/auth/refresh', AbortSignal.timeout(15000))
  const gen = generation
  refreshing ??= (navigator.locks ? navigator.locks.request('travelpal-refresh', { signal: AbortSignal.timeout(20000) }, post) : post())
    .then(async (res) => {
      if (gen !== generation) return null // the session changed while this was in flight: not ours to install
      if (!res.ok) {
        accessToken = null // keep userId: this tab's UI is still that user's, so a later different user must reload
        return null
      }
      const s = (await res.json()) as Session
      if (gen !== generation) return null
      if (userId && userId !== s.user.id) {
        // Another tab signed in as someone else: never hand their token to this tab's cache; boot fresh.
        accessToken = userId = null
        window.location.reload()
        return null
      }
      accessToken = s.accessToken
      userId = s.user.id
      return s
    })
    .catch(() => null)
    .finally(() => (refreshing = null))
  return refreshing
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const req = { method: init.method ?? 'GET', body: init.body === undefined ? undefined : JSON.stringify(init.body) }
  const gen = generation
  let res = await send(path, req)
  if (res.status === 401 && gen === generation && accessToken && (await refreshSession()) && gen === generation) {
    res = await send(path, req)
  }
  return parse<T>(res)
}

/** POSTs a multipart form, e.g. a file upload. */
export async function startSession(path: '/api/auth/login' | '/api/auth/register', body: unknown): Promise<User> {
  const s = await parse<Session>(await send(path, { method: 'POST', body: JSON.stringify(body) }))
  generation++
  accessToken = s.accessToken
  userId = s.user.id
  return s.user
}

/** Throws if the server couldn't end the session (the cookie would still be valid), leaving the user signed in. */
export async function endSession(): Promise<void> {
  const res = await postWithCsrf('/api/auth/logout')
  if (!res.ok) throw new ApiError(res.status, "Couldn't sign out. Check your connection and try again.")
  generation++
  accessToken = userId = null
}

/** Permanently deletes the signed-in account (the password is checked again on the server). */
export async function deleteAccount(password: string): Promise<void> {
  await parse<void>(await send('/api/me', { method: 'DELETE', body: JSON.stringify({ password }) }))
  generation++
  accessToken = userId = null
}

/**
 * Reads a server-sent-event stream with the bearer token (EventSource can't send headers or a body).
 * Calls onEvent(name, data) per event; resolves when the stream ends. A body makes it a POST (FormData as-is, for uploads).
 */
export async function readEvents(
  path: string, onEvent: (name: string, data: string) => void, signal: AbortSignal, body?: unknown,
): Promise<void> {
  const init: RequestInit = body === undefined ? { signal }
    : { signal, method: 'POST', body: body instanceof FormData ? body : JSON.stringify(body) }
  const gen = generation
  let res = await send(path, init)
  if (res.status === 401 && (await refreshSession()) && gen === generation) res = await send(path, init)
  if (!res.ok || !res.body) {
    const detail = await res.json().catch(() => null)
    throw new ApiError(res.status, detail?.detail ?? 'The connection dropped. Try again.')
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    buffer += value
    const events = buffer.split('\n\n')
    buffer = events.pop()!
    for (const e of events) {
      const lines = e.split('\n')
      const name = lines.find((l) => l.startsWith('event:'))?.slice(6).trim()
      const data = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
      if (name) onEvent(name, data)
    }
  }
}
