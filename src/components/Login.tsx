import { createSignal, For, onSettled, Show } from 'solid-js'
import { finishOidc, login, type OidcProvider, oidcConfig, oidcLoginUrl } from '../api'

const COMPLETE_PATH = '/oidc/complete'

export default function Login(props: { onDone: () => void }) {
  const [server, setServer] = createSignal(localStorage.getItem('stamboom.server') ?? '')
  const [user, setUser] = createSignal('')
  const [pass, setPass] = createSignal('')
  const [error, setError] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const [providers, setProviders] = createSignal<OidcProvider[]>([])
  const [localDisabled, setLocalDisabled] = createSignal(false)
  const [completing, setCompleting] = createSignal(location.pathname.endsWith(COMPLETE_PATH))

  onSettled(() => {
    void oidcConfig().then(c => {
      setProviders(c.providers)
      setLocalDisabled(c.localDisabled)
    })
    if (!completing()) return
    const fragment = location.hash
    history.replaceState(null, '', location.pathname.slice(0, -COMPLETE_PATH.length) + '/')
    finishOidc(fragment)
      .then(() => props.onDone())
      .catch(err => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setCompleting(false))
  })

  const submit = async (e: SubmitEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await login(server() || window.location.origin, user(), pass())
      try {
        localStorage.setItem('stamboom.server', server())
      } catch {
        /* not essential */
      }
      props.onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main class="login">
      <form class="login-card" onSubmit={submit}>
        <h1>Stamboom</h1>
        <Show when={!completing()} fallback={<p class="muted">Signing you in…</p>}>
          <Show when={providers().length && !server()}>
            <div class="login-providers">
              <For each={providers()}>
                {p => (
                  <a class="button provider" href={oidcLoginUrl(p.id)}>
                    Sign in with {p.name}
                  </a>
                )}
              </For>
            </div>
            <Show when={!localDisabled()}>
              <p class="login-or">
                <span>or with your username</span>
              </p>
            </Show>
          </Show>
          <Show when={!localDisabled()}>
            <Show when={!providers().length}>
              <p class="muted">Sign in with your Gramps Web account.</p>
            </Show>
            <label>
              <span>Username</span>
              <input autocomplete="username" required value={user()} onInput={e => setUser(e.currentTarget.value)} />
            </label>
            <label>
              <span>Password</span>
              <input
                type="password"
                autocomplete="current-password"
                required
                value={pass()}
                onInput={e => setPass(e.currentTarget.value)}
              />
            </label>
            <details>
              <summary>Server</summary>
              <label>
                <span>Gramps Web API address</span>
                <input
                  type="url"
                  placeholder={window.location.origin}
                  value={server()}
                  onInput={e => setServer(e.currentTarget.value)}
                />
              </label>
              <p class="muted small">Leave empty when Stamboom is served from the same address as Gramps Web.</p>
            </details>
          </Show>
        </Show>
        <Show when={error()}>
          <p class="error" role="alert">
            {error()}
          </p>
        </Show>
        <Show when={!completing() && !localDisabled()}>
          <button class="primary" type="submit" disabled={busy()}>
            {busy() ? 'Signing in…' : 'Sign in'}
          </button>
        </Show>
      </form>
    </main>
  )
}
