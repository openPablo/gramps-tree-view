import { get } from './api'
import type { GrampsDate } from './dates'

export interface ProfileEvent {
  type: string
  date: string
  place_name: string
  role: string
  description?: string
}

export interface FamilyProfile {
  handle: string
  father?: { handle: string }
  mother?: { handle: string }
  marriage?: { date?: string; place_name?: string }
  relationship?: string
}

export interface RawEvent {
  handle: string
  type: string
  date: GrampsDate
  place: string
}

export interface Details {
  handle: string
  events: ProfileEvent[]
  families: FamilyProfile[]
  notes: string[]
  media: { handle: string; desc: string; mime: string }[]
  rawEvents: RawEvent[]
  birthIndex: number
  deathIndex: number
  eventRefs: { ref: string }[]
}

interface RawDetails {
  handle: string
  birth_ref_index: number
  death_ref_index: number
  event_ref_list: { ref: string }[]
  profile: { events?: ProfileEvent[]; families?: FamilyProfile[] }
  extended: {
    notes?: { text?: { string?: string } }[]
    media?: { handle: string; desc: string; mime: string }[]
    events?: RawEvent[]
  }
}

const cache = new Map<string, Promise<Details>>()

export function details(handle: string): Promise<Details> {
  let p = cache.get(handle)
  if (!p) {
    p = get<RawDetails>(`/api/people/${handle}?profile=all&extend=note_list,media_list,event_ref_list`).then(r => ({
      handle: r.handle,
      events: r.profile.events ?? [],
      families: r.profile.families ?? [],
      notes: (r.extended.notes ?? []).map(n => n.text?.string ?? '').filter(Boolean),
      media: r.extended.media ?? [],
      rawEvents: r.extended.events ?? [],
      birthIndex: r.birth_ref_index,
      deathIndex: r.death_ref_index,
      eventRefs: r.event_ref_list,
    }))
    p.catch(() => cache.delete(handle))
    cache.set(handle, p)
  }
  return p
}

export function forgetDetails(handles?: string[]) {
  if (!handles) cache.clear()
  else handles.forEach(h => cache.delete(h))
}
