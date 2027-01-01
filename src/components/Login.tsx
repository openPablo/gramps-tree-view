import { createSignal, Show } from 'solid-js'
import { login } from '../api'

export default function Login(props: { onDone: () => void }) {
  const [server, setServer] = createSignal(localStorage.getItem('stamboom.server') ?? '')
  const [user, setUser] = createSignal('')
  const [pass, setPass] = createSignal('')
  const [error, setError] = createSignal('')
  const [busy, setBusy] = createSignal(false)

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
        <p class="muted">Sign in with your Gramps Web account.</p>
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
        <Show when={error()}>
          <p class="error" role="alert">
            {error()}
          </p>
        </Show>
        <button class="primary" type="submit" disabled={busy()}>
          {busy() ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  )
}
