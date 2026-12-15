import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, endSession, refreshSession, startSession } from './api'

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const session = (token: string) => ({ accessToken: token, user: { id: '1', email: 'a@b.c', displayName: 'A' } })

afterEach(() => vi.unstubAllGlobals())
const other = { accessToken: 'bob', user: { id: '2', email: 'b@b.c', displayName: 'B' } }

describe('api client', () => {
  it('sends the bearer token and retries once after refreshing an expired one', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(200, session('t1')))
      .mockResolvedValueOnce(json(401))
      .mockResolvedValueOnce(json(200, session('t2')))
      .mockResolvedValueOnce(json(200, [{ id: 'trip' }]))
    vi.stubGlobal('fetch', fetch)

    await startSession('/api/auth/login', { email: 'a', password: 'b' })
    expect(await api('/api/trips')).toEqual([{ id: 'trip' }])
    expect(fetch.mock.calls[1][1].headers.get('Authorization')).toBe('Bearer t1')
    expect(fetch.mock.calls[2][0]).toBe('/api/auth/refresh')
    expect(fetch.mock.calls[3][1].headers.get('Authorization')).toBe('Bearer t2')
    expect(fetch.mock.calls[2][1].headers.get('Authorization')).toBeNull()
    expect(fetch.mock.calls[2][1].headers.get('X-XSRF-TOKEN')).toBe('test-xsrf')
  })

  it('logout sends the CSRF token but not the (possibly expired) bearer', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json(200, session('t1'))).mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    await startSession('/api/auth/login', {})
    await endSession()
    const h = new Headers(fetch.mock.calls[1][1].headers)
    expect(h.get('Authorization')).toBeNull()
    expect(h.get('X-XSRF-TOKEN')).toBe('test-xsrf')
  })

  it('surfaces problem-detail messages and handles 204', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(json(400, { detail: 'End date is before start date' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response('not json', { status: 500 })))
    await expect(api('/api/trips', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 400, message: 'End date is before start date' })
    expect(await api('/api/trips/1', { method: 'DELETE' })).toBeUndefined()
    await expect(api('/api/x')).rejects.toBeInstanceOf(ApiError)
  })

  it('shares one refresh between concurrent callers and clears the token when it fails', async () => {
    const fetch = vi.fn().mockResolvedValue(json(401))
    vi.stubGlobal('fetch', fetch)
    const [a, b] = await Promise.all([refreshSession(), refreshSession()])
    expect(a).toBeNull()
    expect(b).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('echoes the CSRF cookie on refresh, fetching it first if missing', async () => {
    const fetch = vi.fn().mockResolvedValue(json(401))
    vi.stubGlobal('fetch', fetch)
    await refreshSession()
    expect(new Headers(fetch.mock.calls[0][1].headers).get('X-XSRF-TOKEN')).toBe('test-xsrf')

    document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT'
    fetch.mockClear()
    fetch.mockImplementation(async (url: string) => {
      if (url === '/api/auth/csrf') document.cookie = 'XSRF-TOKEN=fresh-token'
      return json(401)
    })
    await refreshSession()
    expect(fetch.mock.calls[0][0]).toBe('/api/auth/csrf')
    expect(new Headers(fetch.mock.calls[1][1].headers).get('X-XSRF-TOKEN')).toBe('fresh-token')
    document.cookie = 'XSRF-TOKEN=test-xsrf'
  })

  it.each([['logout', endSession], ['refresh', refreshSession]])('%s refetches a stale CSRF cookie on 403 and retries once', async (name, call) => {
    const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === '/api/auth/csrf') document.cookie = 'XSRF-TOKEN=fresh-token'
      return url === `/api/auth/${name}` && fetch.mock.calls.length === 1 ? json(403) : json(200, session('t'))
    })
    vi.stubGlobal('fetch', fetch)
    await call()
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([`/api/auth/${name}`, '/api/auth/csrf', `/api/auth/${name}`])
    expect(new Headers(fetch.mock.calls[2][1]?.headers).get('X-XSRF-TOKEN')).toBe('fresh-token')
    document.cookie = 'XSRF-TOKEN=test-xsrf'
  })

  it('logout calls the server', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    await endSession()
    expect(fetch.mock.calls[0][0]).toBe('/api/auth/logout')
  })

  it('does not adopt a token for a different user after a refresh; reloads instead', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(200, session('t1')))
      .mockResolvedValueOnce(json(401))
      .mockResolvedValueOnce(json(200, other))
    vi.stubGlobal('fetch', fetch)
    await startSession('/api/auth/login', {})
    await expect(api('/api/trips')).rejects.toBeInstanceOf(ApiError)
    expect(reload).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledTimes(3) // no retry with Bob's token
  })

  it('endSession rejects on a non-ok response or a network failure and keeps the token', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(200, session('t1')))
      .mockResolvedValueOnce(json(500))
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(json(200, []))
    vi.stubGlobal('fetch', fetch)
    await startSession('/api/auth/login', {})
    await expect(endSession()).rejects.toBeInstanceOf(ApiError)
    await expect(endSession()).rejects.toThrow('offline')
    await api('/api/trips')
    expect(fetch.mock.calls[3][1].headers.get('Authorization')).toBe('Bearer t1')
  })

  it('refreshes under a navigator lock when available, and resolves null on network errors', async () => {
    const request = vi.fn((_n: string, _o: unknown, cb: () => Promise<Response>) => cb())
    vi.stubGlobal('navigator', { ...navigator, locks: { request } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json(200, session('t9'))).mockRejectedValueOnce(new TypeError('offline')))
    expect((await refreshSession())?.accessToken).toBe('t9')
    expect(request).toHaveBeenCalledWith('travelpal-refresh', expect.objectContaining({ signal: expect.any(AbortSignal) }), expect.any(Function))
    expect(await refreshSession()).toBeNull()
  })

  it('after a failed refresh, a different user is not accepted without a reload', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(json(200, session('t1'))).mockResolvedValueOnce(json(401)).mockResolvedValueOnce(json(200, other)))
    await startSession('/api/auth/login', {})
    expect(await refreshSession()).toBeNull()
    expect(await refreshSession()).toBeNull()
    expect(reload).toHaveBeenCalled()
  })

  it('does not retry a 401 request after the session changed in flight', async () => {
    let resolve!: (r: Response) => void
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(200, session('t1')))
      .mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)))
      .mockResolvedValueOnce(json(200, other))
    vi.stubGlobal('fetch', fetch)
    await startSession('/api/auth/login', {})
    const p = api('/api/trips')
    const assertion = expect(p).rejects.toMatchObject({ status: 401 })
    await startSession('/api/auth/login', {})
    resolve(json(401))
    await assertion
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('does not install a refresh that completes after the session changed', async () => {
    let resolve!: (r: Response) => void
    const fetch = vi.fn()
      .mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)))
      .mockResolvedValueOnce(json(200, other))
    vi.stubGlobal('fetch', fetch)
    const p = refreshSession()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    await startSession('/api/auth/login', {})
    resolve(json(200, session('stale')))
    expect(await p).toBeNull()
    const f = vi.fn().mockResolvedValue(json(200, [])); vi.stubGlobal('fetch', f)
    await api('/api/x')
    expect(f.mock.calls[0][1].headers.get('Authorization')).toBe('Bearer bob')
  })

  it('resolves null when the refresh is aborted', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => init.signal?.aborted ? Promise.reject(new DOMException('x', 'AbortError')) : new Promise(() => {})))
    expect(await refreshSession()).toBeNull()
    expect(timeout).toHaveBeenCalledWith(15000)
    timeout.mockRestore()
  })
})
