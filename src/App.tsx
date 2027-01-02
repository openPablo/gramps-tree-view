import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { canAdd, canEdit, get, isLoggedIn, logout } from './api'
import Access, { canManageUsers, loadUsers, waiting } from './components/Access'
import Login from './components/Login'
import PeopleList from './components/PeopleList'
import Search from './components/Search'
import Sheet from './components/Sheet'
import { details, forgetDetails } from './details'
import { createFamilies } from './families'
import { forgetPlaces } from './edit'
import { children, fullName, type Graph, halfSiblings, loadGraph, parents, rowMates } from './graph'
import { type Point, treeLayout } from './layout'
import { type CardTab, type Direction, TreeView } from './tree/TreeView'

const LAST_KEY = 'stamboom.last'
const VIEW_KEY = 'stamboom.view'

type View = 'tree' | 'list' | 'families'
const VIEWS: View[] = ['tree', 'list', 'families']

function storedView(): View {
  try {
    const v = localStorage.getItem(VIEW_KEY) as View
    return VIEWS.includes(v) ? v : 'tree'
  } catch {
    return 'tree'
  }
}

function storedLast() {
  try {
    return localStorage.getItem(LAST_KEY)
  } catch {
    return null
  }
}

async function homePerson(g: Graph) {
  const config = await fetch('/config.json', { cache: 'no-store' })
    .then(r => (r.ok ? (r.json() as Promise<{ homePerson?: string }>) : null))
    .catch(() => null)
  const configured = config?.homePerson?.trim()
  if (configured && g.byId.has(configured)) return configured
  if (configured && g.people.has(configured)) return g.people.get(configured)!.id
  const meta = await get<{ default_person?: string | null }>('/api/metadata/').catch(() => null)
  const def = meta?.default_person ? g.people.get(meta.default_person) : undefined
  return def?.id ?? [...g.byId.keys()].sort()[0]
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
  const [menu, setMenu] = createSignal(false)
  const [expanded, setExpanded] = createSignal(false)
  const [mode, setMode] = createSignal<View>(storedView())
  const [access, setAccess] = createSignal(false)
  const [pending, setPending] = createSignal(0)
  let swipeY: number | null = null
  const [home, setHome] = createSignal<string | null>(null)
  let host!: HTMLDivElement
  let famHost!: HTMLDivElement
  let view: TreeView | null = null
  let famView: TreeView | null = null
  let shownGraph: Graph | null = null
  let famShown: Graph | null = null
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
      const homeId = await homePerson(g)
      setHome(g.byId.get(homeId)?.handle ?? null)
      let id = decodeURIComponent(location.hash.slice(1))
      if (!g.byId.has(id)) id = storedLast() ?? ''
      if (!g.byId.has(id)) id = homeId
      history.replaceState(null, '', `#${id}`)
      applyHash(g)
      checkPending()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!isLoggedIn()) setLoggedIn(false)
      setError(msg)
    }
  }

  const notify = (message: string) => {
    clearTimeout(toastTimer)
    setToast(message)
    toastTimer = window.setTimeout(() => setToast(''), 3500)
  }

  const checkPending = () => {
    if (!canManageUsers()) return
    loadUsers()
      .then(users => setPending(waiting(users).length))
      .catch(() => undefined)
  }

  const onSaved = async (changed: string[], message: string) => {
    forgetDetails(changed)
    forgetPlaces()
    const g = await loadGraph()
    setGraph(g)
    setVersion(v => v + 1)
    notify(message)
  }

  const spots = createMemo(() => {
    const g = graph()
    return g ? treeLayout(g) : null
  })

  const fam = createFamilies(graph, focus)

  const shown = createMemo<{ g: Graph; spots: Map<string, Point> } | null>(() => {
    if (mode() === 'families') {
      const c = fam.chart()
      return c ? { g: c.graph, spots: c.spots } : null
    }
    const g = graph()
    const sp = spots()
    return g && sp ? { g, spots: sp } : null
  })

  const activeView = () => (mode() === 'families' ? famView : view)

  const row = (g: Graph, f: string) => {
    const sp = shown()?.spots
    const at = sp?.get(f)
    const spot = (h: string) => sp?.get(h)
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
    const g = shown()?.g
    const f = focus()
    if (!g || !f || !g.people.has(f)) return
    const target = targets(g, f)[dir]
    if (!target) return
    lateral = dir === 'left' || dir === 'right' ? { from: f, dir } : null
    go(target)
  }

  const moves = createMemo(() => {
    const g = shown()?.g
    const f = focus()
    if (!g || !f || !g.people.has(f)) return {}
    return targets(g, f)
  })

  const showView = (v: View) => {
    setMode(v)
    setAccess(false)
    setHelp(false)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* not essential */
    }
  }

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
      if (access()) return
      if (e.key === 'v') {
        e.preventDefault()
        showView(VIEWS[(VIEWS.indexOf(mode()) + 1) % VIEWS.length])
        return
      }
      if (mode() === 'list') {
        if (e.key === '/') {
          e.preventDefault()
          searchInput?.focus()
        }
        return
      }
      const action: Record<string, () => void> = {
        '/': () => searchInput?.focus(),
        '?': () => setHelp(v => !v),
        '+': () => activeView()?.zoomBy(1.25),
        '=': () => activeView()?.zoomBy(1.25),
        '-': () => activeView()?.zoomBy(0.8),
        c: () => activeView()?.recenter(),
        l: () => mode() === 'tree' && setLens(v => !v),
        Enter: () => {
          const f = focus()
          if (mode() === 'families' && f && fam.descendants()(f)) fam.toggle(f)
        },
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
      famView?.destroy()
    }
  })

  createEffect(
    () => [graph(), focus(), spots()] as const,
    ([g, f, layout]) => {
      if (!g || !f || !layout || !host) return
      if (!view) {
        try {
          view = new TreeView(host, { onSelect: go, onHover: h => void details(h).catch(() => undefined), onTab: t => go(t.handle) })
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
          return
        }
      }
      if (g !== shownGraph) {
        shownGraph = g
        view.setGraph(g, layout)
      }
      view.setTabs(kinTabs(g, f))
      view.setFocus(f)
    },
  )

  const kinTabs = (g: Graph, f: string): CardTab[] => {
    const me = g.people.get(f)
    return halfSiblings(g, f).map(({ handle, via }) => {
      const p = g.people.get(handle)!
      const rel = p.sex === 'F' ? 'half-sister' : p.sex === 'M' ? 'half-brother' : 'half-sibling'
      const parent = g.people.get(via)
      return {
        handle,
        side: 'below',
        kind: 'kin',
        text: `½ ${rel}`,
        title: `${rel[0].toUpperCase()}${rel.slice(1)} of ${me ? fullName(me) : ''}${parent ? `, through ${fullName(parent)}` : ''}`,
      }
    })
  }

  const onTab = (t: CardTab) => {
    if (t.side === 'below') fam.toggle(t.handle)
    else fam.showFamilyOf(t.handle)
    if (t.side === 'above' || t.handle !== focus()) go(t.handle)
  }

  createEffect(
    () => (mode() === 'families' ? ([fam.chart(), focus()] as const) : null),
    state => {
      if (!state || !famHost) return
      const [c, f] = state
      if (!c || !f) return
      if (!famView) {
        try {
          famView = new TreeView(famHost, { onSelect: go, onHover: h => void details(h).catch(() => undefined), onTab })
          famView.setLens(false)
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
          return
        }
      }
      if (c.graph !== famShown) {
        famShown = c.graph
        famView.setGraph(c.graph, c.spots)
      }
      famView.setTabs(c.tabs)
      if (c.graph.people.has(f)) famView.setFocus(f)
    },
  )

  createEffect(
    () => [moves(), mode()] as const,
    ([m, v]) => {
      ;(v === 'families' ? famView : view)?.setHints(m)
      ;(v === 'families' ? view : famView)?.setHints({})
    },
  )
  createEffect(lens, on => view?.setLens(on))

  const sheetKey = createMemo(() => {
    const f = focus()
    const g = graph()
    return f && g ? { f, g, v: version() } : null
  })

  const signOut = () => {
    logout()
    view?.destroy()
    famView?.destroy()
    view = null
    famView = null
    shownGraph = null
    famShown = null
    setGraph(null)
    setFocus(null)
    setAccess(false)
    setPending(0)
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
          <button type="button" class="menu-toggle" aria-label="Menu" aria-expanded={menu() ? 'true' : 'false'} onClick={() => setMenu(v => !v)}>
            <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 5h12M3 9h12M3 13h12" /></svg>
            <Show when={pending()}>
              <span class="menu-dot" aria-label={`${pending()} waiting for access`} />
            </Show>
          </button>
          <div class={{ 'bar-actions': true, open: menu() }} onClick={() => setMenu(false)}>
            <div class="view-switch" role="group" aria-label="View">
              <button type="button" aria-pressed={mode() === 'tree' ? 'true' : 'false'} title="Family tree (V)" onClick={() => showView('tree')}>
                Tree
              </button>
              <button type="button" aria-pressed={mode() === 'list' ? 'true' : 'false'} title="List of everyone (V)" onClick={() => showView('list')}>
                List
              </button>
              <button type="button" aria-pressed={mode() === 'families' ? 'true' : 'false'} title="Families, folded (V)" onClick={() => showView('families')}>
                Families
              </button>
            </div>
            <Show when={mode() === 'tree' && !access()}>
              <button type="button" aria-pressed={lens() ? 'true' : 'false'} title="Highlight the selected person's bloodline (L)" onClick={() => setLens(v => !v)}>
                Bloodline
              </button>
            </Show>
            <Show when={mode() !== 'list' && !access()}>
              <button type="button" onClick={() => activeView()?.recenter()}>
                Centre
              </button>
            </Show>
            <Show when={canManageUsers()}>
              <button type="button" class="access-toggle" aria-pressed={access() ? 'true' : 'false'} onClick={() => setAccess(v => !v)}>
                Access
                <Show when={pending()}>
                  <span class="badge" aria-label={`${pending()} waiting`}>
                    {pending()}
                  </span>
                </Show>
              </button>
            </Show>
            <button type="button" onClick={signOut}>
              Sign out
            </button>
          </div>
        </header>

        <div class={`stage mode-${mode()}`} onPointerDown={() => setMenu(false)}>
          <div class="tree-host" ref={host} />
          <div class="tree-host fam-host" ref={famHost} />
          <Show when={mode() === 'list' && graph()}>
            {g => <PeopleList graph={g()} focus={focus()} onPick={go} />}
          </Show>
          <Show when={mode() === 'families' && graph()}>
            <div class="family-bar">
              <label for="family-root">Descendants of</label>
              <select id="family-root" value={fam.root() ?? ''} onChange={e => fam.reroot(e.currentTarget.value)}>
                <For each={fam.rootChoices()}>
                  {h => (
                    <option value={h}>
                      {nameOf(h)} · {fam.descendants()(h)} descendants
                    </option>
                  )}
                </For>
              </select>
              <button type="button" onClick={() => fam.openAll()} title="Unfold every branch">
                Open all
              </button>
              <button type="button" onClick={() => fam.foldAll()} title="Fold everything except the way to the selected person">
                Fold
              </button>
            </div>
          </Show>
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
            <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={() => activeView()?.zoomBy(1.25)}>
              <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M9 4v10M4 9h10" /></svg>
            </button>
            <button type="button" aria-label="Zoom out" title="Zoom out (−)" onClick={() => activeView()?.zoomBy(0.8)}>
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
                <dt><kbd>Enter</kbd></dt>
                <dd>In Families: fold or unfold the selected person's descendants</dd>
                <dt><kbd>V</kbd></dt>
                <dd>Switch between the tree, the list and the families</dd>
              </dl>
              <p>The arrows on the cards show where each key goes. Relatives placed far away are linked by a label instead of a long line: click it to fly there.</p>
              <button type="button" onClick={() => setHelp(false)}>Close</button>
            </div>
          </Show>
        </div>

        <div class={{ 'sheet-wrap': true, expanded: expanded() }} onPointerDown={() => setMenu(false)}>
          <button
            type="button"
            class="sheet-handle"
            aria-label={expanded() ? 'Show less' : 'Show more'}
            aria-expanded={expanded() ? 'true' : 'false'}
            onPointerDown={e => (swipeY = e.clientY)}
            onPointerUp={e => {
              const dy = swipeY === null ? 0 : e.clientY - swipeY
              swipeY = null
              if (dy < -24) setExpanded(true)
              else if (dy > 24) setExpanded(false)
              else setExpanded(v => !v)
            }}
          >
            <span />
          </button>
          <Show when={sheetKey()} keyed>
            {k => (
              <Sheet graph={k.g} focus={k.f} canEdit={canEdit()} canAdd={canAdd()} onGo={go} onSaved={onSaved} />
            )}
          </Show>
        </div>

        <Show when={access()}>
          <Access
            graph={graph()}
            onGo={h => {
              setAccess(false)
              go(h)
            }}
            onClose={() => setAccess(false)}
            onChanged={users => setPending(waiting(users).length)}
            notify={notify}
          />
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
