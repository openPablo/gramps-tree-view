import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { canAdd, canEdit, get, isLoggedIn, logout } from './api'
import Login from './components/Login'
import Search from './components/Search'
import Sheet from './components/Sheet'
import { details, forgetDetails } from './details'
import { forgetPlaces } from './edit'
import { children, fullName, type Graph, loadGraph, parents, rowMates } from './graph'
import { treeLayout } from './layout'
import { type Direction, TreeView } from './tree/TreeView'

const LAST_KEY = 'stamboom.last'

function storedLast() {
  try {
    return localStorage.getItem(LAST_KEY)
  } catch {
    return null
  }
}

export default function App() {
  const [loggedIn, setLoggedIn] = createSignal(isLoggedIn())
  const [graph, setGraph] = createSignal<Graph | null>(null)
  const [focus, setFocus] = createSignal<string | null>(null)
  const [version, setVersion] = createSignal(0)
  const [trail, setTrail] = createSignal<string[]>([])
  const [error, setError] = createSignal('')
  const [toast, setToast] = createSignal('')
  const [help, setHelp] = createSignal(false)
  const [lens, setLens] = createSignal(true)
  const [home, setHome] = createSignal<string | null>(null)
  let host!: HTMLDivElement
  let view: TreeView | null = null
  let shownGraph: Graph | null = null
  let searchInput: HTMLInputElement | undefined
  let toastTimer = 0
  const downTo = new Map<string, string>()
  const upTo = new Map<string, string>()
  const leftTo = new Map<string, string>()
  const rightTo = new Map<string, string>()
  let lateral: { from: string; dir: 'left' | 'right' } | null = null

  const go = (handle: string) => {
    const p = graph()?.people.get(handle)
    if (!p) return
    if (location.hash !== `#${p.id}`) location.hash = p.id
    else applyHash()
  }

  const applyHash = (g = graph()) => {
    if (!g) return
    const id = decodeURIComponent(location.hash.slice(1))
    const p = g.byId.get(id)
    if (!p) return
    const prev = focus()
    if (prev && prev !== p.handle) {
      if (parents(g, prev).includes(p.handle)) downTo.set(p.handle, prev)
      if (parents(g, p.handle).includes(prev)) upTo.set(p.handle, prev)
      if (lateral?.from === prev) (lateral.dir === 'right' ? leftTo : rightTo).set(p.handle, prev)
    }
    lateral = null
    setFocus(p.handle)
    setTrail(t => [...t.filter(h => h !== p.handle), p.handle].slice(-8))
    try {
      localStorage.setItem(LAST_KEY, p.id)
    } catch {
      /* not essential */
    }
  }

  const start = async () => {
    setError('')
    try {
      const g = await loadGraph()
      setGraph(g)
      if (!g.people.size) return
      let id = decodeURIComponent(location.hash.slice(1))
      if (!g.byId.has(id)) id = storedLast() ?? ''
      if (!g.byId.has(id)) {
        const meta = await get<{ default_person?: string | null }>('/api/metadata/').catch(() => null)
        const def = meta?.default_person ? g.people.get(meta.default_person) : undefined
        id = def?.id ?? [...g.byId.keys()].sort()[0]
      }
      setHome(g.byId.get(id)?.handle ?? null)
      history.replaceState(null, '', `#${id}`)
      applyHash(g)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!isLoggedIn()) setLoggedIn(false)
      setError(msg)
    }
  }

  const onSaved = async (changed: string[], message: string) => {
    forgetDetails(changed)
    forgetPlaces()
    const g = await loadGraph()
    setGraph(g)
    setVersion(v => v + 1)
    clearTimeout(toastTimer)
    setToast(message)
    toastTimer = window.setTimeout(() => setToast(''), 3500)
  }

  const spots = createMemo(() => {
    const g = graph()
    return g ? treeLayout(g) : null
  })

  const row = (g: Graph, f: string) => {
    const at = spots()?.get(f)
    const spot = (h: string) => spots()?.get(h)
    return rowMates(g, f)
      .filter(h => {
        const p = spot(h)
        return p && at && Math.abs(p.y - at.y) < 1
      })
      .sort((a, b) => spot(a)!.x - spot(b)!.x)
  }

  const targets = (g: Graph, f: string): Partial<Record<Direction, string>> => {
    const ps = parents(g, f)
    const back = upTo.get(f)
    const kids = children(g, f)
    const down = downTo.get(f)
    const order = row(g, f)
    const i = order.indexOf(f)
    const left = leftTo.get(f)
    const right = rightTo.get(f)
    return {
      up: back && ps.includes(back) ? back : ps[0],
      down: down && kids.includes(down) ? down : kids[0],
      left: left && order.indexOf(left) >= 0 && order.indexOf(left) < i ? left : order[i - 1],
      right: right && order.indexOf(right) > i ? right : order[i + 1],
    }
  }

  const move = (dir: Direction) => {
    const g = graph()
    const f = focus()
    if (!g || !f) return
    const target = targets(g, f)[dir]
    if (!target) return
    lateral = dir === 'left' || dir === 'right' ? { from: f, dir } : null
    go(target)
  }

  const moves = createMemo(() => {
    const g = graph()
    const f = focus()
    if (!g || !f) return {}
    return targets(g, f)
  })

  const nameOf = (h: string | undefined) => {
    const p = h ? graph()?.people.get(h) : undefined
    return p ? fullName(p) : ''
  }

  onSettled(() => {
    if (loggedIn()) start()
    const onHash = () => applyHash()
    const onKey = (e: KeyboardEvent) => {
      const t = e.target
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable], .sheet form')) return
      if (e.key === 'Escape' && help()) {
        setHelp(false)
        return
      }
      if (e.altKey || e.metaKey || e.ctrlKey) return
      const action: Record<string, () => void> = {
        '/': () => searchInput?.focus(),
        '?': () => setHelp(v => !v),
        '+': () => view?.zoomBy(1.25),
        '=': () => view?.zoomBy(1.25),
        '-': () => view?.zoomBy(0.8),
        c: () => view?.recenter(),
        l: () => setLens(v => !v),
        h: () => {
          const h = home()
          if (h) go(h)
        },
      }
      if (action[e.key]) {
        e.preventDefault()
        action[e.key]()
        return
      }
      const dir = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const)[e.key as string]
      if (dir) {
        e.preventDefault()
        move(dir)
      }
    }
    window.addEventListener('hashchange', onHash)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('keydown', onKey)
      view?.destroy()
    }
  })

  createEffect(
    () => [graph(), focus(), spots()] as const,
    ([g, f, layout]) => {
      if (!g || !f || !layout || !host) return
      if (!view) {
        try {
          view = new TreeView(host, { onSelect: go, onHover: h => void details(h).catch(() => undefined) })
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
          return
        }
      }
      if (g !== shownGraph) {
        shownGraph = g
        view.setGraph(g, layout)
      }
      view.setFocus(f)
    },
  )

  createEffect(moves, m => view?.setHints(m))
  createEffect(lens, on => view?.setLens(on))

  const sheetKey = createMemo(() => {
    const f = focus()
    const g = graph()
    return f && g ? { f, g, v: version() } : null
  })

  const signOut = () => {
    logout()
    view?.destroy()
    view = null
    shownGraph = null
    setGraph(null)
    setFocus(null)
    setLoggedIn(false)
  }

  return (
    <Show when={loggedIn()} fallback={<Login onDone={() => (setLoggedIn(true), start())} />}>
      <div class="app">
        <header class="bar">
          <div class="brand">
            <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
              <g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <circle cx="14" cy="6" r="3.5" />
                <circle cx="6" cy="22" r="3.5" />
                <circle cx="22" cy="22" r="3.5" />
                <path d="M14 9.5V15M6 18.5V15H22V18.5" />
              </g>
            </svg>
            <span>Stamboom</span>
          </div>
          <Show when={graph()}>{g => <Search graph={g()} onPick={go} inputRef={el => (searchInput = el)} />}</Show>
          <div class="bar-actions">
            <button type="button" aria-pressed={lens() ? 'true' : 'false'} title="Highlight the selected person's bloodline (L)" onClick={() => setLens(v => !v)}>
              Bloodline
            </button>
            <button type="button" onClick={() => view?.recenter()}>
              Centre
            </button>
            <button type="button" onClick={signOut}>
              Sign out
            </button>
          </div>
        </header>

        <div class="stage">
          <div class="tree-host" ref={host} />
          <Show when={error()}>
            <div class="stage-message" role="alert">
              <p>{error()}</p>
              <button type="button" onClick={() => start()}>
                Try again
              </button>
            </div>
          </Show>
          <Show when={graph() && graph()!.people.size === 0}>
            <div class="stage-message">
              <p>This tree has no people yet. Add the first person in Gramps Web.</p>
            </div>
          </Show>
          <Show when={!graph() && !error()}>
            <div class="stage-message">
              <p>Opening the family tree…</p>
            </div>
          </Show>

          <nav class="trail" aria-label="Recently visited">
            <For each={trail()}>
              {h => (
                <button type="button" class={{ current: h === focus() }} onClick={() => go(h)}>
                  {graph()?.people.get(h) ? fullName(graph()!.people.get(h)!) : ''}
                </button>
              )}
            </For>
          </nav>

          <div class="zoom" role="group" aria-label="Zoom">
            <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={() => view?.zoomBy(1.25)}>
              <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M9 4v10M4 9h10" /></svg>
            </button>
            <button type="button" aria-label="Zoom out" title="Zoom out (−)" onClick={() => view?.zoomBy(0.8)}>
              <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 9h10" /></svg>
            </button>
          </div>

          <div class="pad" role="group" aria-label="Move through the family">
            <button type="button" class="pad-help" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" aria-expanded={help() ? 'true' : 'false'} onClick={() => setHelp(v => !v)}>
              ?
            </button>
            <button type="button" aria-label={`Go to parent ${nameOf(moves().up)}`} title={nameOf(moves().up)} disabled={!moves().up} onClick={() => move('up')}>
              <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 11l5-5 5 5" /></svg>
            </button>
            <span />
            <button type="button" aria-label={`Go left to ${nameOf(moves().left)}`} title={nameOf(moves().left)} disabled={!moves().left} onClick={() => move('left')}>
              <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M11 4L6 9l5 5" /></svg>
            </button>
            <button type="button" aria-label={`Go to child ${nameOf(moves().down)}`} title={nameOf(moves().down)} disabled={!moves().down} onClick={() => move('down')}>
              <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 7l5 5 5-5" /></svg>
            </button>
            <button type="button" aria-label={`Go right to ${nameOf(moves().right)}`} title={nameOf(moves().right)} disabled={!moves().right} onClick={() => move('right')}>
              <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M7 4l5 5-5 5" /></svg>
            </button>
          </div>

          <Show when={help()}>
            <div class="help" role="dialog" aria-label="Keyboard shortcuts">
              <h2>Keyboard</h2>
              <dl>
                <dt><kbd>↑</kbd> <kbd>↓</kbd></dt>
                <dd>Parent, child. Going back retraces your steps.</dd>
                <dt><kbd>←</kbd> <kbd>→</kbd></dt>
                <dd>Along the row: partners and brothers and sisters.</dd>
                <dt><kbd>/</kbd></dt>
                <dd>Search</dd>
                <dt><kbd>+</kbd> <kbd>−</kbd></dt>
                <dd>Zoom</dd>
                <dt><kbd>L</kbd></dt>
                <dd>Highlight the bloodline: ancestors, descendants and their partners</dd>
                <dt><kbd>C</kbd></dt>
                <dd>Centre on the selected person</dd>
                <dt><kbd>H</kbd></dt>
                <dd>Back to the home person</dd>
              </dl>
              <p>The arrows on the cards show where each key goes. Relatives placed far away are linked by a label instead of a long line: click it to fly there.</p>
              <button type="button" onClick={() => setHelp(false)}>Close</button>
            </div>
          </Show>
        </div>

        <Show when={sheetKey()} keyed>
          {k => (
            <Sheet graph={k.g} focus={k.f} canEdit={canEdit()} canAdd={canAdd()} onGo={go} onSaved={onSaved} />
          )}
        </Show>

        <Show when={toast()}>
          <div class="toast" role="status">
            {toast()}
          </div>
        </Show>
      </div>
    </Show>
  )
}
