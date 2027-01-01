const STORE = 'stamboom.auth'

interface Auth {
  base: string
  access: string
  refresh: string
  issued: number
}

const ACCESS_LIFETIME_MS = 14 * 60 * 1000

let auth: Auth | null = load()
let refreshing: Promise<void> | null = null

function load(): Auth | null {
  try {
    const raw = localStorage.getItem(STORE)
    return raw ? (JSON.parse(raw) as Auth) : null
  } catch {
    return null
  }
}

function save(a: Auth | null) {
  auth = a
  try {
    if (a) localStorage.setItem(STORE, JSON.stringify(a))
    else localStorage.removeItem(STORE)
  } catch {
    /* storage unavailable: stay logged in for this tab only */
  }
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export function isLoggedIn() {
  return auth !== null
}

export function apiBase() {
  return auth?.base ?? ''
}

export function permissions(): string[] {
  if (!auth) return []
  try {
    const payload = JSON.parse(atob(auth.access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return payload.permissions ?? []
  } catch {
    return []
  }
}

export const canEdit = () => permissions().includes('EditObject')
export const canAdd = () => permissions().includes('AddObject')

async function readError(resp: Response) {
  try {
    const body = await resp.json()
    return body?.error?.message ?? body?.message ?? resp.statusText
  } catch {
    return resp.statusText || `Error ${resp.status}`
  }
}

export async function login(base: string, username: string, password: string) {
  const cleanBase = base.trim().replace(/\/+$/, '')
  const resp = await fetch(`${cleanBase}/api/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  if (resp.status === 401 || resp.status === 403) throw new ApiError('Wrong username or password', resp.status)
  if (!resp.ok) throw new ApiError(await readError(resp), resp.status)
  const data = await resp.json()
  save({ base: cleanBase, access: data.access_token, refresh: data.refresh_token, issued: Date.now() })
}

export interface OidcProvider {
  id: string
  name: string
}

export async function oidcConfig(): Promise<{ providers: OidcProvider[]; localDisabled: boolean }> {
  try {
    const resp = await fetch('/api/oidc/config/', { headers: { Accept: 'application/json' } })
    if (!resp.ok) return { providers: [], localDisabled: false }
    const data = await resp.json()
    if (!data?.enabled) return { providers: [], localDisabled: false }
    const providers = (data.providers ?? []).map((p: OidcProvider) => ({ id: p.id, name: p.name }))
    return { providers, localDisabled: !!data.disable_local_auth }
  } catch {
    return { providers: [], localDisabled: false }
  }
}

export const oidcLoginUrl = (provider: string) => `/api/oidc/login/?provider=${encodeURIComponent(provider)}`

const OIDC_ERRORS: Record<string, string> = {
  login_failed: 'Signing in with that account did not work. Please try again.',
  account_not_active: 'Your account is waiting for an administrator to activate it.',
}

export async function finishOidc(fragment: string) {
  const params = new URLSearchParams(fragment.replace(/^#/, ''))
  const error = params.get('error')
  if (error) throw new ApiError(OIDC_ERRORS[error] ?? `Sign-in failed (${error})`, 401)
  const code = params.get('code')
  if (!code) throw new ApiError('Sign-in was interrupted. Please try again.', 400)
  const resp = await fetch('/api/oidc/tokens/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ code }),
  })
  if (!resp.ok) throw new ApiError(await readError(resp), resp.status)
  const data = await resp.json()
  save({ base: '', access: data.access_token, refresh: data.refresh_token, issued: Date.now() })
}

export function logout() {
  save(null)
}

async function refreshAccess() {
  if (!auth) throw new ApiError('Not logged in', 401)
  const current = auth
  const resp = await fetch(`${current.base}/api/token/refresh/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${current.refresh}`, Accept: 'application/json' },
  })
  if (!resp.ok) {
    save(null)
    throw new ApiError('Your session has ended. Please log in again.', 401)
  }
  const data = await resp.json()
  save({ ...current, access: data.access_token, issued: Date.now() })
}

async function token() {
  if (!auth) throw new ApiError('Not logged in', 401)
  if (Date.now() - auth.issued > ACCESS_LIFETIME_MS) {
    refreshing ??= refreshAccess().finally(() => (refreshing = null))
    await refreshing
  }
  return auth!.access
}

export function mediaUrl(path: string) {
  return auth ? `${auth.base}${path}${path.includes('?') ? '&' : '?'}jwt=${auth.access}` : ''
}

export interface Response2<T> {
  data: T
  etag: string | null
  notModified: boolean
}

export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  opts: { etag?: string | null } = {},
  retried = false,
): Promise<Response2<T>> {
  const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${await token()}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (opts.etag) headers['If-None-Match'] = opts.etag
  const resp = await fetch(`${auth!.base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (resp.status === 401 && !retried) {
    await refreshAccess()
    return request<T>(method, path, body, opts, true)
  }
  if (resp.status === 304) return { data: undefined as T, etag: resp.headers.get('ETag'), notModified: true }
  if (!resp.ok) throw new ApiError(await readError(resp), resp.status)
  const text = await resp.text()
  const data = (text ? JSON.parse(text) : undefined) as T
  return { data, etag: resp.headers.get('ETag'), notModified: false }
}

export const get = async <T>(path: string) => (await request<T>('GET', path)).data
export const put = async <T>(path: string, body: unknown) => (await request<T>('PUT', path, body)).data
export const post = async <T>(path: string, body: unknown) => (await request<T>('POST', path, body)).data
