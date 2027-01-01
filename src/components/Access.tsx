import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { ApiError, get, permissions, request } from '../api'
import { fullName, type Graph, lifespan, searchPeople } from '../graph'

export interface User {
  name: string
  full_name: string
  email: string | null
  role: number
  person_handle: string | null
  oidc_accounts?: { provider_id: string; email: string | null }[]
}

export const ROLES: { value: number; label: string; about: string }[] = [
  { value: 1, label: 'Member', about: 'Sees the whole tree, including living people. Changes nothing.' },
  { value: 2, label: 'Contributor', about: 'Can also add people and notes, but not change or delete what is there.' },
  { value: 3, label: 'Editor', about: 'Can add, change and delete anything in the tree.' },
  { value: 4, label: 'Owner', about: 'Editor, and can also let people in and manage their access.' },
  { value: 5, label: 'Admin', about: 'Owner, and can change server settings.' },
  { value: 0, label: 'Guest', about: 'Sees only people marked public. Living people are hidden.' },
]

const roleName = (r: number) => ROLES.find(x => x.value === r)?.label ?? (r === -2 ? 'Email not confirmed' : 'No access')

export const canManageUsers = () => permissions().includes('ViewOtherUser')

export async function loadUsers() {
  return get<User[]>('/api/users/')
}

export const waiting = (users: User[]) => users.filter(u => u.role < 0)

interface Props {
  graph: Graph | null
  onGo: (handle: string) => void
  onClose: () => void
  onChanged: (users: User[]) => void
  notify: (message: string) => void
}

export default function Access(props: Props) {
  const [users, setUsers] = createSignal<User[] | null>(null)
  const [me, setMe] = createSignal('')
  const [error, setError] = createSignal('')
  const [busy, setBusy] = createSignal<string | null>(null)
  const [picked, setPicked] = createSignal<Record<string, number>>({})
  const [linking, setLinking] = createSignal<string | null>(null)
  const [query, setQuery] = createSignal('')
  const [copied, setCopied] = createSignal('')
  const mayMakeAdmin = permissions().includes('MakeAdmin')
  const mayDelete = permissions().includes('DeleteUser')
  const link = `${location.origin}/`

  const refresh = async () => {
    try {
      const before = new Map((users() ?? []).map(u => [u.name, u]))
      const list = (await loadUsers()).map(u => {
        const old = before.get(u.name)
        return old && JSON.stringify(old) === JSON.stringify(u) ? old : u
      })
      list.sort((a, b) => b.role - a.role || label(a).localeCompare(label(b)))
      setUsers(list)
      props.onChanged(list)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  onSettled(() => {
    void refresh()
    void get<User>('/api/users/-/')
      .then(u => setMe(u.name))
      .catch(() => undefined)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !linking()) props.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const label = (u: User) => u.full_name || u.name
  const viaGoogle = (u: User) => (u.oidc_accounts ?? []).some(a => a.provider_id === 'google') || u.name.startsWith('google_')
  const person = (h: string | null) => (h ? props.graph?.people.get(h) : undefined)
  const roleChoices = createMemo(() => ROLES.filter(r => r.value !== 5 || mayMakeAdmin))

  const change = async (u: User, body: Record<string, unknown>, message: string) => {
    setBusy(u.name)
    setError('')
    try {
      await request('PUT', `/api/users/${encodeURIComponent(u.name)}/`, body)
      props.notify(message)
      await refresh()
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const remove = async (u: User) => {
    if (!confirm(`Delete the account of ${label(u)}? They can sign in again later, but will have to be let in again.`)) return
    setBusy(u.name)
    setError('')
    try {
      await request('DELETE', `/api/users/${encodeURIComponent(u.name)}/`)
      props.notify(`Deleted the account of ${label(u)}`)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      setTimeout(() => setCopied(''), 2000)
    } catch {
      setCopied('')
      prompt('Copy this:', text)
    }
  }

  const invite = () =>
    `Hi! Our family tree is online at ${link}\n\nOpen it and choose "Sign in with Google". After your first sign-in I still have to let you in, so it may take a little while before you can see the tree.`

  const matches = createMemo(() => (props.graph ? searchPeople(props.graph, query(), 6) : []))

  const RoleSelect = (p: { user: User; value: number; onPick: (v: number) => void; disabled?: boolean }) => (
    <select
      aria-label={`Role of ${label(p.user)}`}
      value={String(p.value)}
      disabled={p.disabled || busy() === p.user.name || (p.user.role === 5 && !mayMakeAdmin)}
      onChange={e => p.onPick(Number(e.currentTarget.value))}
    >
      <For each={roleChoices()}>{r => <option value={String(r.value)}>{r.label}</option>}</For>
      <Show when={p.user.role === 5 && !mayMakeAdmin}>
        <option value="5">Admin</option>
      </Show>
    </select>
  )

  const Who = (p: { user: User }) => (
    <div class="access-who">
      <strong>{label(p.user)}</strong>
      <span class="muted small">
        {[p.user.email, viaGoogle(p.user) ? 'Google sign-in' : `username ${p.user.name}`].filter(Boolean).join(' · ')}
      </span>
    </div>
  )

  return (
    <section class="access" aria-labelledby="access-title">
      <div class="access-inner">
        <header class="access-head">
          <h1 id="access-title">Who can see the tree</h1>
          <button type="button" onClick={() => props.onClose()}>
            Back to the tree
          </button>
        </header>

        <Show when={error()}>
          <p class="error" role="alert">
            {error()}
          </p>
        </Show>

        <div class="access-card invite">
          <h2>Invite someone</h2>
          <p>
            Send them the link. They sign in with their Google account and then show up below under <em>Waiting to be let in</em>,
            where you choose what they may do.
          </p>
          <div class="invite-actions">
            <code>{link}</code>
            <button type="button" onClick={() => copy('link', link)}>
              {copied() === 'link' ? 'Copied' : 'Copy link'}
            </button>
            <button type="button" onClick={() => copy('message', invite())}>
              {copied() === 'message' ? 'Copied' : 'Copy invitation'}
            </button>
          </div>
        </div>

        <Show when={users()} fallback={<p class="muted">Loading accounts…</p>}>
          {list => (
            <>
              <Show when={waiting(list()).length}>
                <div class="access-card waiting">
                  <h2>Waiting to be let in</h2>
                  <ul class="access-list">
                    <For each={waiting(list())}>
                      {u => (
                        <li>
                          <Who user={u} />
                          <div class="access-actions">
                            <RoleSelect user={u} value={picked()[u.name] ?? 1} onPick={v => setPicked(s => ({ ...s, [u.name]: v }))} />
                            <button
                              type="button"
                              class="primary"
                              disabled={busy() === u.name}
                              onClick={() => {
                                const role = picked()[u.name] ?? 1
                                void change(u, { role }, `${label(u)} is now a ${roleName(role)}`)
                              }}
                            >
                              Let in
                            </button>
                            <Show when={mayDelete}>
                              <button type="button" class="quiet" disabled={busy() === u.name} onClick={() => remove(u)}>
                                Delete
                              </button>
                            </Show>
                          </div>
                        </li>
                      )}
                    </For>
                  </ul>
                </div>
              </Show>

              <div class="access-card">
                <h2>Has access</h2>
                <ul class="access-list">
                  <For each={list().filter(u => u.role >= 0)}>
                    {u => (
                      <li>
                        <Who user={u} />
                        <div class="access-person">
                          <Show
                            when={linking() === u.name}
                            fallback={
                              <Show
                                when={person(u.person_handle)}
                                fallback={
                                  <button type="button" class="quiet" onClick={() => (setQuery(''), setLinking(u.name))}>
                                    Link to a person
                                  </button>
                                }
                              >
                                {p => (
                                  <span class="access-linked">
                                    <span class="muted small">In the tree: </span>
                                    <button type="button" class="link" onClick={() => props.onGo(p().handle)}>
                                      {fullName(p())}
                                    </button>
                                    <button type="button" class="quiet" onClick={() => (setQuery(''), setLinking(u.name))}>
                                      Change
                                    </button>
                                  </span>
                                )}
                              </Show>
                            }
                          >
                            <div class="access-link-search">
                              <input
                                type="search"
                                placeholder="Who is this in the tree?"
                                aria-label={`Person in the tree for ${label(u)}`}
                                value={query()}
                                ref={el => requestAnimationFrame(() => el.focus())}
                                onInput={e => setQuery(e.currentTarget.value)}
                                onKeyDown={e => {
                                  if (e.key === 'Escape') setLinking(null)
                                }}
                              />
                              <Show when={matches().length}>
                                <ul>
                                  <For each={matches()}>
                                    {p => (
                                      <li>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setLinking(null)
                                            void change(u, { person_handle: p.handle }, `${label(u)} is linked to ${fullName(p)}`)
                                          }}
                                        >
                                          {fullName(p)} <span class="muted small">{lifespan(p)}</span>
                                        </button>
                                      </li>
                                    )}
                                  </For>
                                </ul>
                              </Show>
                              <button type="button" class="quiet" onClick={() => setLinking(null)}>
                                Cancel
                              </button>
                            </div>
                          </Show>
                        </div>
                        <div class="access-actions">
                          <Show when={u.name === me()} fallback={
                            <RoleSelect
                              user={u}
                              value={u.role}
                              onPick={v => {
                                if (v === u.role) return
                                void change(u, { role: v }, `${label(u)} is now a ${roleName(v)}`)
                              }}
                            />
                          }>
                            <span class="muted small access-you">{roleName(u.role)} (you)</span>
                          </Show>
                          <Show when={u.name !== me()}>
                            <button
                              type="button"
                              class="quiet"
                              disabled={busy() === u.name || (u.role === 5 && !mayMakeAdmin)}
                              onClick={() => {
                                if (confirm(`Take away the access of ${label(u)}? Their account stays, and you can let them in again.`))
                                  void change(u, { role: -1 }, `${label(u)} no longer has access`)
                              }}
                            >
                              Remove access
                            </button>
                          </Show>
                        </div>
                      </li>
                    )}
                  </For>
                </ul>
              </div>

              <details class="access-card roles">
                <summary>What the roles mean</summary>
                <dl>
                  <For each={ROLES.filter(r => r.value !== 5 || mayMakeAdmin)}>
                    {r => (
                      <>
                        <dt>{r.label}</dt>
                        <dd>{r.about}</dd>
                      </>
                    )}
                  </For>
                </dl>
              </details>
            </>
          )}
        </Show>
      </div>
    </section>
  )
}
