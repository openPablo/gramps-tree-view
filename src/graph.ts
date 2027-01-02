import { apiBase, request } from './api'

export type Sex = 'M' | 'F' | 'U'

export interface LifeEvent {
  date: string
  place: string
}

export interface Person {
  handle: string
  id: string
  given: string
  surname: string
  sex: Sex
  birth: LifeEvent | null
  death: LifeEvent | null
  died: boolean
  photo: string | null
  parentFamilies: string[]
  families: string[]
}

export interface ChildRef {
  ref: string
  frel: string
  mrel: string
}

export interface Family {
  handle: string
  father: string | null
  mother: string | null
  children: ChildRef[]
  type: string
}

export interface Graph {
  people: Map<string, Person>
  families: Map<string, Family>
  byId: Map<string, Person>
}

const PEOPLE_PATH =
  '/api/people/?keys=handle,gramps_id,gender,family_list,parent_family_list,media_list,profile&profile=self'
const FAMILY_PATH = '/api/families/?keys=handle,father_handle,mother_handle,child_ref_list,type'

interface RawProfileEvent {
  type?: string
  date?: string
  place?: string
  place_name?: string
}

interface RawPerson {
  handle: string
  gramps_id: string
  family_list: string[]
  parent_family_list: string[]
  media_list: { ref: string }[]
  profile: {
    name_given: string
    name_surname: string
    sex: Sex
    birth: RawProfileEvent
    death: RawProfileEvent
  }
}

interface RawFamily {
  handle: string
  father_handle: string | null
  mother_handle: string | null
  child_ref_list: ChildRef[]
  type: string
}

function event(raw: RawProfileEvent | undefined): LifeEvent | null {
  if (!raw || (!raw.date && !raw.place_name && !raw.place)) return null
  return { date: raw.date ?? '', place: raw.place_name || raw.place || '' }
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    try {
      const req = indexedDB.open('stamboom', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('cache')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function cacheGet<T>(key: string): Promise<{ etag: string; data: T } | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise(resolve => {
    const req = db.transaction('cache').objectStore('cache').get(key)
    req.onsuccess = () => resolve(req.result ?? null)
    req.onerror = () => resolve(null)
  })
}

async function cachePut(key: string, value: unknown) {
  const db = await openDb()
  if (!db) return
  db.transaction('cache', 'readwrite').objectStore('cache').put(value, key)
}

async function cachedList<T>(path: string): Promise<T[]> {
  const key = `${apiBase()}${path}`
  const cached = await cacheGet<T[]>(key)
  const resp = await request<T[]>('GET', path, undefined, { etag: cached?.etag })
  if (resp.notModified && cached) return cached.data
  if (resp.etag) await cachePut(key, { etag: resp.etag, data: resp.data })
  return resp.data
}

export async function loadGraph(): Promise<Graph> {
  const [rawPeople, rawFamilies] = await Promise.all([
    cachedList<RawPerson>(PEOPLE_PATH),
    cachedList<RawFamily>(FAMILY_PATH),
  ])
  const people = new Map<string, Person>()
  const byId = new Map<string, Person>()
  for (const r of rawPeople) {
    const p: Person = {
      handle: r.handle,
      id: r.gramps_id,
      given: r.profile.name_given,
      surname: r.profile.name_surname,
      sex: r.profile.sex,
      birth: event(r.profile.birth),
      death: event(r.profile.death),
      died: !!(r.profile.death?.type || r.profile.death?.date),
      photo: r.media_list[0]?.ref ?? null,
      parentFamilies: r.parent_family_list,
      families: r.family_list,
    }
    people.set(p.handle, p)
    byId.set(p.id, p)
  }
  const families = new Map<string, Family>()
  for (const r of rawFamilies) {
    families.set(r.handle, {
      handle: r.handle,
      father: r.father_handle || null,
      mother: r.mother_handle || null,
      children: r.child_ref_list,
      type: r.type,
    })
  }
  return { people, families, byId }
}

export function fullName(p: Person) {
  return [p.given, p.surname].filter(Boolean).join(' ') || 'Unnamed'
}

export function year(e: LifeEvent | null) {
  return e?.date.match(/\d{3,4}/)?.[0] ?? ''
}

const PRESUMED_DEAD_AFTER = 110

export function deceased(p: Person) {
  if (p.died) return true
  const b = Number(year(p.birth))
  return b > 0 && new Date().getFullYear() - b > PRESUMED_DEAD_AFTER
}

export function lifespan(p: Person) {
  const b = year(p.birth)
  const d = year(p.death)
  if (b && d) return `${b} – ${d}`
  if (b) return `born ${b}`
  if (d) return `died ${d}`
  return ''
}

export function initials(p: Person) {
  return ((p.given[0] ?? '') + (p.surname[0] ?? '')).toUpperCase() || '?'
}

export function parents(g: Graph, handle: string): string[] {
  const p = g.people.get(handle)
  const fam = p && g.families.get(p.parentFamilies[0])
  return fam ? ([fam.father, fam.mother].filter(Boolean) as string[]) : []
}

export function partnerIn(f: Family, handle: string) {
  return f.father === handle ? f.mother : f.father
}

export function unions(g: Graph, handle: string): Family[] {
  const p = g.people.get(handle)
  return (p?.families ?? []).map(h => g.families.get(h)).filter((f): f is Family => !!f)
}

export function children(g: Graph, handle: string): string[] {
  return unions(g, handle).flatMap(f => f.children.map(c => c.ref)).filter(h => g.people.has(h))
}

export function siblings(g: Graph, handle: string): string[] {
  const p = g.people.get(handle)
  const fam = p && g.families.get(p.parentFamilies[0])
  return fam ? fam.children.map(c => c.ref).filter(h => h !== handle && g.people.has(h)) : []
}

export function halfSiblings(g: Graph, handle: string): { handle: string; via: string }[] {
  const p = g.people.get(handle)
  if (!p) return []
  const own = new Set(p.parentFamilies)
  const full = new Set(siblings(g, handle))
  const out = new Map<string, string>()
  for (const fh of p.parentFamilies) {
    const f = g.families.get(fh)
    for (const par of f ? [f.father, f.mother] : []) {
      if (!par) continue
      for (const u of unions(g, par)) {
        if (own.has(u.handle)) continue
        for (const c of u.children) {
          if (c.ref !== handle && !full.has(c.ref) && !out.has(c.ref) && g.people.has(c.ref)) out.set(c.ref, par)
        }
      }
    }
  }
  return [...out].map(([handle, via]) => ({ handle, via }))
}

export function siblingOrder(g: Graph, handle: string): string[] {
  const p = g.people.get(handle)
  const fam = p && g.families.get(p.parentFamilies[0])
  return fam ? fam.children.map(c => c.ref).filter(h => g.people.has(h)) : [handle]
}

export function norm(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

export function dateKey(e: LifeEvent | null) {
  const full = e?.date.match(/(?<!\d)(\d{3,4})-(\d\d)-(\d\d)/)
  if (full) return Number(full[1]) * 10000 + Number(full[2]) * 100 + Number(full[3])
  const y = year(e)
  return y ? Number(y) * 10000 : null
}

export function searchPeople(g: Graph, query: string, limit = 8): Person[] {
  const tokens = norm(query).split(/\s+/).filter(Boolean)
  if (!tokens.length) return []
  const hits: { p: Person; score: number }[] = []
  for (const p of g.people.values()) {
    const hay = norm(`${p.given} ${p.surname} ${p.id} ${year(p.birth)}`)
    if (tokens.every(t => hay.includes(t))) {
      const score = tokens.reduce((s, t) => s + (hay.startsWith(t) ? 2 : 0) + (norm(p.given).startsWith(t) ? 1 : 0), 0)
      hits.push({ p, score })
    }
  }
  hits.sort((a, b) => b.score - a.score || fullName(a.p).localeCompare(fullName(b.p)))
  return hits.slice(0, limit).map(h => h.p)
}

export function partners(g: Graph, handle: string): string[] {
  return unions(g, handle)
    .map(f => partnerIn(f, handle))
    .filter((h): h is string => !!h && g.people.has(h))
}

export function rowMates(g: Graph, handle: string): string[] {
  const out = new Set<string>()
  for (const seed of [handle, ...partners(g, handle)]) {
    for (const s of siblingOrder(g, seed)) {
      out.add(s)
      for (const p of partners(g, s)) out.add(p)
    }
  }
  return [...out]
}

export function bloodline(g: Graph, handle: string) {
  const blood = new Set<string>([handle])
  const up = [handle]
  while (up.length) {
    for (const p of parents(g, up.pop()!)) {
      if (!blood.has(p)) {
        blood.add(p)
        up.push(p)
      }
    }
  }
  const down = [handle]
  while (down.length) {
    for (const c of children(g, down.pop()!)) {
      if (!blood.has(c)) {
        blood.add(c)
        down.push(c)
      }
    }
  }
  const kin = new Set([...siblings(g, handle), ...halfSiblings(g, handle).map(h => h.handle)])
  const line = new Set([...blood, ...kin])
  for (const h of blood) for (const p of partners(g, h)) line.add(p)
  return { blood, line, kin }
}
