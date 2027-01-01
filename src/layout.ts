import type { Graph } from './graph'

export const CARD_W = 216
export const CARD_H = 76
export const ROW = 170
const GAP = 28
const GROUP_GAP = 64
const COUPLE_GAP = 44
const COMPONENT_GAP = 400

export interface Point {
  x: number
  y: number
}

interface Unit {
  members: string[]
  gen: number
}

const unitWidth = (u: Unit) => u.members.length * CARD_W + (u.members.length - 1) * COUPLE_GAP
const memberOffset = (u: Unit, i: number) => i * (CARD_W + COUPLE_GAP) - (unitWidth(u) - CARD_W) / 2

/** One fixed position per person for the whole tree: rows are generations. */
export function treeLayout(g: Graph): Map<string, Point> {
  const gen = new Map<string, number>()
  const components: string[][] = []
  const coll = new Intl.Collator(undefined, { numeric: true })
  const ids = [...g.people.values()].sort((a, b) => coll.compare(a.id, b.id))

  for (const seed of ids) {
    if (gen.has(seed.handle)) continue
    const comp: string[] = []
    gen.set(seed.handle, 0)
    const queue = [seed.handle]
    for (let qi = 0; qi < queue.length; qi++) {
      const h = queue[qi]
      comp.push(h)
      const p = g.people.get(h)!
      const gh = gen.get(h)!
      const visit = (o: string | null, d: number) => {
        if (!o || gen.has(o) || !g.people.has(o)) return
        gen.set(o, gh + d)
        queue.push(o)
      }
      for (const fh of p.parentFamilies) {
        const f = g.families.get(fh)
        if (!f) continue
        visit(f.father, -1)
        visit(f.mother, -1)
        f.children.forEach(c => visit(c.ref, 0))
      }
      for (const fh of p.families) {
        const f = g.families.get(fh)
        if (!f) continue
        visit(f.father === h ? f.mother : f.father, 0)
        f.children.forEach(c => visit(c.ref, 1))
      }
    }
    components.push(comp)
  }

  const out = new Map<string, Point>()
  components.sort((a, b) => b.length - a.length)
  let shelfX = 0
  let shelfY = 0
  let shelfH = 0
  let wrap = 0
  components.forEach((comp, i) => {
    const placed = layoutComponent(g, comp, gen)
    let min = Infinity
    let max = -Infinity
    let minGen = Infinity
    let maxGen = -Infinity
    for (const [, p] of placed) {
      min = Math.min(min, p.x - CARD_W / 2)
      max = Math.max(max, p.x + CARD_W / 2)
      minGen = Math.min(minGen, p.y)
      maxGen = Math.max(maxGen, p.y)
    }
    const w = max - min
    const h = (maxGen - minGen + 1) * ROW
    if (i === 0) {
      wrap = Math.max(w, 3000)
      shelfY = h + COMPONENT_GAP
    } else if (shelfX > 0 && shelfX + w > wrap) {
      shelfX = 0
      shelfY += shelfH + ROW
      shelfH = 0
    }
    const ox = i === 0 ? 0 : shelfX
    const oy = i === 0 ? 0 : shelfY
    for (const [hd, p] of placed) out.set(hd, { x: p.x - min + ox, y: (p.y - minGen) * ROW + oy })
    if (i > 0) {
      shelfX += w + GROUP_GAP * 2
      shelfH = Math.max(shelfH, h)
    }
  })
  return out
}

function layoutComponent(g: Graph, comp: string[], gen: Map<string, number>) {
  const unitOf = new Map<string, Unit>()
  const units: Unit[] = []
  for (const h of comp) {
    if (unitOf.has(h)) continue
    const members: string[] = []
    const walk = (m: string) => {
      if (unitOf.has(m) || members.includes(m) || gen.get(m) !== gen.get(h)) return
      members.push(m)
      for (const fh of g.people.get(m)!.families) {
        const f = g.families.get(fh)
        const other = f && (f.father === m ? f.mother : f.father)
        if (other && g.people.has(other)) walk(other)
      }
    }
    walk(h)
    const blood = members.findIndex(m => g.people.get(m)!.parentFamilies.length > 0)
    if (blood > 0 && members.length === 2) members.reverse()
    const u: Unit = { members, gen: gen.get(h)! }
    members.forEach(m => unitOf.set(m, u))
    units.push(u)
  }

  const parentUnits = (u: Unit) => {
    const out: Unit[] = []
    for (const m of u.members) {
      const f = g.families.get(g.people.get(m)!.parentFamilies[0] ?? '')
      if (!f) continue
      for (const p of [f.father, f.mother]) {
        const pu = p ? unitOf.get(p) : undefined
        if (pu && pu.gen === u.gen - 1 && !out.includes(pu)) out.push(pu)
      }
    }
    return out
  }
  const childUnits = (u: Unit) => {
    const out: { unit: Unit; child: string; family: string }[] = []
    for (const m of u.members) {
      for (const fh of g.people.get(m)!.families) {
        const f = g.families.get(fh)
        if (!f || (f.father !== m && f.mother !== m)) continue
        for (const c of f.children) {
          const cu = unitOf.get(c.ref)
          if (cu && cu.gen === u.gen + 1 && !out.some(o => o.unit === cu)) out.push({ unit: cu, child: c.ref, family: fh })
        }
      }
    }
    return out
  }

  const placed = new Map<Unit, number>()
  const rows = new Map<number, [number, number][]>()
  const at = (h: string) => {
    const u = unitOf.get(h)!
    return placed.get(u)! + memberOffset(u, u.members.indexOf(h))
  }

  const topOf = (u: Unit) => {
    const seen = new Set<Unit>([u])
    let cur = u
    for (;;) {
      const up = parentUnits(cur).find(p => !placed.has(p) && !seen.has(p))
      if (!up) return cur
      seen.add(up)
      cur = up
    }
  }

  /** Tidy tree of the not-yet-placed units below root, in coordinates relative to root. */
  const tidy = (root: Unit) => {
    const claimed = new Set<Unit>([root])
    const rel = new Map<Unit, number>()
    const walk = (u: Unit): { contour: Map<number, [number, number]>; list: Unit[] } => {
      const kids = childUnits(u).filter(k => !placed.has(k.unit) && !claimed.has(k.unit))
      kids.forEach(k => claimed.add(k.unit))
      const w = unitWidth(u) / 2
      if (!kids.length) {
        rel.set(u, 0)
        return { contour: new Map([[u.gen, [-w, w]]]), list: [u] }
      }
      const subs = kids.map(k => {
        const r = walk(k.unit)
        return { ...k, contour: r.contour, members: r.list }
      })
      let merged = new Map<number, [number, number]>()
      const offsets: number[] = []
      subs.forEach((sub, idx) => {
        let shift = 0
        if (idx > 0) {
          const gap = sub.family === subs[idx - 1].family ? GAP : GROUP_GAP
          shift = -Infinity
          for (const [gn, [lo]] of sub.contour) {
            const prev = merged.get(gn)
            if (prev) shift = Math.max(shift, prev[1] - lo + gap)
          }
          if (shift === -Infinity) shift = offsets[idx - 1]
        }
        offsets.push(shift)
        for (const [gn, [lo, hi]] of sub.contour) {
          const prev = merged.get(gn)
          merged.set(gn, prev ? [Math.min(prev[0], lo + shift), Math.max(prev[1], hi + shift)] : [lo + shift, hi + shift])
        }
        for (const m of sub.members) rel.set(m, rel.get(m)! + shift)
      })
      const blood = subs.map((sub, idx) => offsets[idx] + memberOffset(sub.unit, sub.unit.members.indexOf(sub.child)))
      const target = (Math.min(...blood) + Math.max(...blood)) / 2
      const parentsInUnit = u.members
        .map((m, idx) => ({ m, idx }))
        .filter(({ m }) => subs.some(sub => {
          const f = g.families.get(sub.family)!
          return f.father === m || f.mother === m
        }))
      const junction = parentsInUnit.reduce((acc, { idx }) => acc + memberOffset(u, idx), 0) / (parentsInUnit.length || 1)
      const centre = target - junction
      for (const sub of subs) for (const m of sub.members) rel.set(m, rel.get(m)! - centre)
      const out = new Map<number, [number, number]>()
      for (const [gn, [lo, hi]] of merged) out.set(gn, [lo - centre, hi - centre])
      const own = out.get(u.gen)
      out.set(u.gen, own ? [Math.min(own[0], -w), Math.max(own[1], w)] : [-w, w])
      rel.set(u, 0)
      return { contour: out, list: [u, ...subs.flatMap(sub => sub.members)] }
    }
    walk(root)
    return rel
  }

  const firstEndAfter = (list: [number, number][], x: number) => {
    let lo = 0, hi = list.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][1] > x) hi = mid; else lo = mid + 1 }
    return lo
  }
  const fits = (rel: Map<Unit, number>, shift: number) => {
    for (const [u, x] of rel) {
      const lo = x + shift - unitWidth(u) / 2
      const hi = x + shift + unitWidth(u) / 2
      const list = rows.get(u.gen)
      if (!list) continue
      for (let i = firstEndAfter(list, lo - GROUP_GAP + 1); i < list.length && list[i][0] < hi + GROUP_GAP - 1; i++) return false
    }
    return true
  }
  const push = (rel: Map<Unit, number>, shift: number, dir: number) => {
    let need = 0
    for (const [u, x] of rel) {
      const lo = x + shift - unitWidth(u) / 2
      const hi = x + shift + unitWidth(u) / 2
      const list = rows.get(u.gen)
      if (!list) continue
      for (let i = firstEndAfter(list, lo - GROUP_GAP + 1); i < list.length && list[i][0] < hi + GROUP_GAP - 1; i++) {
        const [a, b] = list[i]
        need = Math.max(need, dir > 0 ? b + GROUP_GAP - lo : hi - (a - GROUP_GAP))
      }
    }
    return need
  }
  const slide = (rel: Map<Unit, number>, want: number, dir: number) => {
    let s = want
    for (let n; (n = push(rel, s, dir)) > 0; ) s += dir * n
    return s
  }
  const commit = (rel: Map<Unit, number>, want: number) => {
    let best = want
    if (!fits(rel, want)) {
      const r = slide(rel, want, 1)
      const l = slide(rel, want, -1)
      best = Math.abs(r - want) <= Math.abs(l - want) ? r : l
    }
    for (const [u, x] of rel) {
      placed.set(u, x + best)
      const list = rows.get(u.gen) ?? []
      const iv: [number, number] = [x + best - unitWidth(u) / 2, x + best + unitWidth(u) / 2]
      let lo = 0, hi = list.length
      while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][0] < iv[0]) lo = mid + 1; else hi = mid }
      list.splice(lo, 0, iv)
      rows.set(u.gen, list)
    }
  }

  commit(tidy(topOf(unitOf.get(comp[0])!)), 0)
  for (let changed = true; changed; ) {
    changed = false
    for (const u of [...placed.keys()]) {
      for (const pu of parentUnits(u)) {
        if (placed.has(pu)) continue
        const rel = tidy(topOf(pu))
        const m = u.members.find(mm => parentUnits({ ...u, members: [mm] }).includes(pu)) ?? u.members[0]
        const f = g.families.get(g.people.get(m)!.parentFamilies[0])!
        const ps = [f.father, f.mother].filter((p): p is string => !!p && rel.has(unitOf.get(p)!))
        const junction = ps.length ? ps.reduce((acc, p) => {
          const pu2 = unitOf.get(p)!
          return acc + rel.get(pu2)! + memberOffset(pu2, pu2.members.indexOf(p))
        }, 0) / ps.length : 0
        commit(rel, at(m) - junction)
        changed = true
      }
      for (const k of childUnits(u)) {
        if (placed.has(k.unit)) continue
        const rel = tidy(k.unit)
        const f = g.families.get(k.family)!
        const ps = [f.father, f.mother].filter((p): p is string => !!p && placed.has(unitOf.get(p)!))
        const junction = ps.reduce((acc, p) => acc + at(p), 0) / (ps.length || 1)
        commit(rel, junction - memberOffset(k.unit, k.unit.members.indexOf(k.child)))
        changed = true
      }
    }
  }
  for (const u of units) if (!placed.has(u)) commit(tidy(u), 0)

  const out = new Map<string, Point>()
  for (const [u, x] of placed) u.members.forEach((m, i) => out.set(m, { x: x + memberOffset(u, i), y: u.gen }))
  return out
}

