import { get, post, put } from './api'
import { type DateInput, type GrampsDate, isEmptyDate, toGramps } from './dates'
import { type Graph, type Sex } from './graph'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Obj = Record<string, any>

const GENDER: Record<Sex, number> = { F: 0, M: 1, U: 2 }

export const newHandle = () => crypto.randomUUID().replace(/-/g, '')

export interface EventInput {
  date: DateInput
  place: string | null
}

export interface PersonInput {
  given: string
  surname: string
  sex: Sex
  birth: EventInput | null
  death: EventInput | null
}

function writable(obj: Obj): Obj {
  const { extended: _e, profile: _p, backlinks: _b, formatted: _f, ...rest } = obj
  return rest
}

function setName(person: Obj, given: string, surname: string) {
  const name = person.primary_name ?? { _class: 'Name', type: 'Birth Name' }
  name.first_name = given.trim()
  const list: Obj[] = name.surname_list?.length ? name.surname_list : [{ _class: 'Surname', primary: true }]
  list[0] = { ...list[0], surname: surname.trim() }
  name.surname_list = list
  person.primary_name = name
}

function newEvent(type: string, input: EventInput): Obj {
  return { _class: 'Event', handle: newHandle(), type, date: toGramps(input.date), place: input.place ?? '' }
}

/** Saves the birth or death event through its index on the person; creates it when there is none yet. */
async function saveLifeEvent(person: Obj, key: 'birth_ref_index' | 'death_ref_index', type: string, input: EventInput | null) {
  if (!input) return
  const idx: number = person[key] ?? -1
  const ref = idx >= 0 ? person.event_ref_list?.[idx] : null
  if (ref) {
    const event = writable(await get<Obj>(`/api/events/${ref.ref}`))
    event.date = toGramps(input.date, event.date as GrampsDate)
    event.place = input.place ?? ''
    await put(`/api/events/${ref.ref}`, { _class: 'Event', ...event })
    return
  }
  if (isEmptyDate(input.date) && !input.place) return
  const event = newEvent(type, input)
  await post('/api/events/', event)
  person.event_ref_list = [...(person.event_ref_list ?? []), { _class: 'EventRef', ref: event.handle, role: 'Primary' }]
  person[key] = person.event_ref_list.length - 1
}

export async function updatePerson(handle: string, input: PersonInput) {
  const person = writable(await get<Obj>(`/api/people/${handle}`))
  setName(person, input.given, input.surname)
  person.gender = GENDER[input.sex]
  await saveLifeEvent(person, 'birth_ref_index', 'Birth', input.birth)
  await saveLifeEvent(person, 'death_ref_index', 'Death', input.death)
  await put(`/api/people/${handle}`, { _class: 'Person', ...person })
}

export type Relation = 'parent' | 'child' | 'partner'

export interface RelativeInput {
  given: string
  surname: string
  sex: Sex
  birth: EventInput | null
  /** For a child: the family (union) to add them to; null starts a new family without a second parent. */
  family?: string | null
}

export async function addRelative(g: Graph, focus: string, relation: Relation, input: RelativeInput) {
  const me = g.people.get(focus)!
  const person: Obj = { _class: 'Person', handle: newHandle(), gender: GENDER[input.sex], event_ref_list: [] }
  setName(person, input.given, input.surname)
  const objects: Obj[] = []
  if (input.birth && !(isEmptyDate(input.birth.date) && !input.birth.place)) {
    const ev = newEvent('Birth', input.birth)
    objects.push(ev)
    person.event_ref_list = [{ _class: 'EventRef', ref: ev.handle, role: 'Primary' }]
    person.birth_ref_index = 0
  }
  objects.push(person)

  const slotFor = (sex: Sex) => (sex === 'F' ? 'mother_handle' : 'father_handle')
  let familyUpdate: { handle: string; change: (f: Obj) => void } | null = null

  if (relation === 'partner') {
    const meAsMother = me.sex === 'F' || (me.sex === 'U' && input.sex === 'M')
    objects.push({
      _class: 'Family',
      handle: newHandle(),
      type: 'Married',
      father_handle: meAsMother ? person.handle : focus,
      mother_handle: meAsMother ? focus : person.handle,
    })
  } else if (relation === 'child') {
    const fam = input.family ?? null
    if (fam) {
      familyUpdate = { handle: fam, change: f => f.child_ref_list.push({ _class: 'ChildRef', ref: person.handle }) }
    } else {
      objects.push({
        _class: 'Family',
        handle: newHandle(),
        [slotFor(me.sex === 'F' ? 'F' : 'M')]: focus,
        child_ref_list: [{ _class: 'ChildRef', ref: person.handle }],
      })
    }
  } else {
    const fam = me.parentFamilies[0] ? g.families.get(me.parentFamilies[0]) : undefined
    const slot = slotFor(input.sex === 'F' ? 'F' : 'M')
    if (fam) {
      const taken = slot === 'mother_handle' ? fam.mother : fam.father
      if (taken) throw new Error(`${input.sex === 'F' ? 'A mother' : 'A father'} is already recorded for this person.`)
      familyUpdate = { handle: fam.handle, change: f => (f[slot] = person.handle) }
    } else {
      objects.push({ _class: 'Family', handle: newHandle(), [slot]: person.handle, child_ref_list: [{ _class: 'ChildRef', ref: focus }] })
    }
  }

  await post('/api/objects/', objects)
  if (familyUpdate) {
    const f = writable(await get<Obj>(`/api/families/${familyUpdate.handle}`))
    f.child_ref_list ??= []
    familyUpdate.change(f)
    await put(`/api/families/${familyUpdate.handle}`, { _class: 'Family', ...f })
  }
  return person.handle as string
}

export interface PlaceOption {
  handle: string
  name: string
}

let placeCache: Promise<PlaceOption[]> | null = null

export function places(): Promise<PlaceOption[]> {
  placeCache ??= get<{ handle: string; profile: { name: string; parent_places?: { name: string }[] } }[]>(
    '/api/places/?keys=handle,profile&profile=self',
  )
    .then(list =>
      list
        .map(p => ({
          handle: p.handle,
          name: [p.profile.name, ...(p.profile.parent_places ?? []).map(pp => pp.name)].filter(Boolean).join(', '),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    )
    .catch(err => {
      placeCache = null
      throw err
    })
  return placeCache
}

export function forgetPlaces() {
  placeCache = null
}
