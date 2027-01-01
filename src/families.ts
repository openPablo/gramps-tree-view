import { createMemo, createSignal } from 'solid-js'
import { children, type Family, fullName, type Graph, parents, partnerIn, partners, type Person, unions } from './graph'
import { type Point, treeLayout } from './layout'

export interface FamilyTab {
  handle: string
  side: 'below' | 'above'
  text: string
  title: string
  pressed?: boolean
  action: 'fold' | 'family'
}

export interface FamilyChart {
  graph: Graph
  spots: Map<string, Point>
  tabs: FamilyTab[]
}

function topAncestors(g: Graph, h: string) {
  const tops = new Set<string>()
  const seen = new Set<string>()
  const stack = [h]
  while (stack.length) {
    const x = stack.pop()!
    if (seen.has(x)) continue
    seen.add(x)
    const ps = parents(g, x)
    if (!ps.length) tops.add(x)
    stack.push(...ps)
  }
  return [...tops]
}

function pathTo(g: Graph, from: string, to: string): string[] | null {
  const seen = new Set<string>()
  const walk = (h: string): string[] | null => {
    if (h === to) return [h]
    if (seen.has(h)) return null
    seen.add(h)
    for (const k of children(g, h)) {
      const rest = walk(k)
      if (rest) return [h, ...rest]
    }
    return null
  }
  return walk(from)
}

/** Reactive state of the Families view: which ancestor it starts from and which branches are open. */
export function createFamilies(graph: () => Graph | null, focus: () => string | null) {
  const [chosenRoot, setChosenRoot] = createSignal<string | null>(null)
  const [overrides, setOverrides] = createSignal(new Map<string, { open: boolean; at: string | null }>())
  const [epoch, setEpoch] = createSignal(0)

  const descendants = createMemo(() => {
    const g = graph()
    const memo = new Map<string, Set<string>>()
    const below = (h: string, path: Set<string>): Set<string> => {
      const known = memo.get(h)
      if (known) return known
      const out = new Set<string>()
      path.add(h)
      for (const k of g ? children(g, h) : []) {
        if (path.has(k)) continue
        out.add(k)
        for (const d of below(k, path)) out.add(d)
      }
      path.delete(h)
      memo.set(h, out)
      return out
    }
    return (h: string) => below(h, new Set()).size
  })

  // Someone who married in and has no parents here is shown beside their partner.
  const rootsFor = (g: Graph, h: string) => {
    const own = topAncestors(g, h)
    const viaPartners = parents(g, h).length ? [] : partners(g, h).flatMap(p => (parents(g, p).length ? topAncestors(g, p) : []))
    const count = descendants()
    return [...new Set([...viaPartners, ...own])].sort((a, b) => count(b) - count(a) || a.localeCompare(b))
  }

  const bestRoot = (g: Graph, h: string) => rootsFor(g, h)[0] ?? h

  const locate = (g: Graph, r: string, f: string) => {
    const own = pathTo(g, r, f)
    if (own) return own
    for (const p of partners(g, f)) {
      const path = pathTo(g, r, p)
      if (path) return path
    }
    return null
  }

  const root = createMemo(() => {
    const g = graph()
    const f = focus()
    if (!g) return null
    const chosen = chosenRoot()
    if (chosen && g.people.has(chosen) && (!f || locate(g, chosen, f))) return chosen
    return f ? bestRoot(g, f) : null
  })

  const rootChoices = createMemo(() => {
    const g = graph()
    const f = focus()
    const r = root()
    const list = g && f ? rootsFor(g, f) : []
    return r && !list.includes(r) ? [r, ...list] : list
  })

  const onPath = createMemo(() => {
    const g = graph()
    const r = root()
    const f = focus()
    return new Set((g && r && f ? locate(g, r, f) : null)?.slice(0, -1) ?? [])
  })

  const walked = createMemo<{ root: string | null; epoch: number; open: Set<string> }>(prev => {
    const r = root()
    const e = epoch()
    const open = new Set(prev && prev.root === r && prev.epoch === e ? prev.open : [])
    for (const h of onPath()) open.add(h)
    return { root: r, epoch: e, open }
  })

  // The way to the selected person is open unless folded while that person was selected.
  const isOpen = (h: string) => {
    const o = overrides().get(h)
    if (!o) return walked().open.has(h)
    return onPath().has(h) && o.at !== focus() ? true : o.open
  }

  const chart = createMemo<FamilyChart | null>(() => {
    const g = graph()
    const r = root()
    if (!g || !r || !g.people.has(r)) return null
    const people = new Set<string>()
    const fams: Family[] = []
    const shownKids = new Map<string, string[]>()
    const tabs: FamilyTab[] = []
    const count = descendants()
    const done = new Set<string>()
    const add = (h: string, path: Set<string>) => {
      if (done.has(h)) return
      done.add(h)
      people.add(h)
      const open = isOpen(h) && !path.has(h)
      const n = count(h)
      if (n) {
        tabs.push({
          handle: h,
          side: 'below',
          action: 'fold',
          pressed: open,
          text: open ? '−' : `+ ${n}`,
          title: open ? `Fold the descendants of ${fullName(g.people.get(h)!)}` : `Show ${n} ${n === 1 ? 'descendant' : 'descendants'}`,
        })
      }
      path.add(h)
      for (const u of unions(g, h)) {
        const partner = partnerIn(u, h)
        const kids = u.children.map(c => c.ref).filter(k => g.people.has(k))
        if (partner && g.people.has(partner)) people.add(partner)
        else if (!kids.length) continue
        fams.push(u)
        shownKids.set(u.handle, open ? kids : [])
        if (open) for (const k of kids) add(k, path)
      }
      path.delete(h)
    }
    add(r, new Set())

    for (const h of people) {
      if (h === r || parents(g, h).length === 0) continue
      const isLead = fams.some(f => shownKids.get(f.handle)?.includes(h))
      if (isLead) continue
      const other = bestRoot(g, h)
      if (other === r) continue
      tabs.push({ handle: h, side: 'above', action: 'family', text: '↑ family', title: `Show the family of ${fullName(g.people.get(h)!)}` })
    }

    const families = new Map<string, Family>()
    for (const f of fams) {
      families.set(f.handle, {
        ...f,
        father: f.father && people.has(f.father) ? f.father : null,
        mother: f.mother && people.has(f.mother) ? f.mother : null,
        children: f.children.filter(c => shownKids.get(f.handle)!.includes(c.ref)),
      })
    }
    const sub: Graph = { people: new Map(), families, byId: new Map() }
    for (const h of people) {
      const p = g.people.get(h)!
      const copy: Person = {
        ...p,
        parentFamilies: p.parentFamilies.filter(f => families.get(f)?.children.some(c => c.ref === h)),
        families: p.families.filter(f => families.has(f)),
      }
      sub.people.set(h, copy)
      sub.byId.set(copy.id, copy)
    }
    return { graph: sub, spots: treeLayout(sub), tabs }
  }, { lazy: true })

  const reroot = (to: string) => {
    setChosenRoot(to)
    setOverrides(new Map())
  }

  const toggle = (h: string, on?: boolean) => {
    const open = on ?? !isOpen(h)
    setOverrides(m => new Map(m).set(h, { open, at: focus() }))
  }

  const openAll = () => {
    const g = graph()
    const r = root()
    if (!g || !r) return
    const all = new Set<string>()
    const stack = [r]
    while (stack.length) {
      const h = stack.pop()!
      if (all.has(h)) continue
      all.add(h)
      stack.push(...children(g, h))
    }
    const at = focus()
    setOverrides(new Map([...all].map(h => [h, { open: true, at }])))
  }

  const foldAll = () => {
    setOverrides(new Map())
    setEpoch(e => e + 1)
  }

  const showFamilyOf = (h: string) => {
    const g = graph()
    if (g) reroot(bestRoot(g, h))
  }

  return { root, rootChoices, chart, descendants, isOpen, toggle, reroot, openAll, foldAll, showFamilyOf }
}
