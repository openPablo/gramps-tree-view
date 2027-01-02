import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { mediaUrl } from '../api'
import { emptyDate, fromGramps } from '../dates'
import { details as loadDetails, type Details } from '../details'
import { addRelative, type Relation, updatePerson } from '../edit'
import {
  children,
  fullName,
  type Graph,
  halfSiblings,
  initials,
  lifespan,
  parents,
  partnerIn,
  type Person,
  siblings,
  unions,
} from '../graph'
import PersonForm, { type FormResult, type FormValues } from './PersonForm'

type Mode = 'view' | 'edit' | Relation

interface Props {
  graph: Graph
  focus: string
  canEdit: boolean
  canAdd: boolean
  onGo: (handle: string) => void
  onSaved: (changed: string[], message: string) => Promise<void>
}

function Portrait(props: { person: Person; size: number }) {
  const [broken, setBroken] = createSignal(false)
  return (
    <span class="portrait" style={{ width: `${props.size}px`, height: `${props.size}px` }}>
      {initials(props.person)}
      <Show when={props.person.photo && !broken()}>
        <img alt="" src={mediaUrl(`/api/media/${props.person.photo}/thumbnail/240?square=true`)} onError={() => setBroken(true)} />
      </Show>
    </span>
  )
}

export default function Sheet(props: Props) {
  const [mode, setMode] = createSignal<Mode>('view')
  const [det, setDet] = createSignal<Details | null>(null)
  const [loadError, setLoadError] = createSignal('')
  const person = createMemo(() => props.graph.people.get(props.focus)!)

  onSettled(() => {
    loadDetails(props.focus)
      .then(setDet)
      .catch(err => setLoadError(err instanceof Error ? err.message : String(err)))
  })

  const family = createMemo(() => {
    const g = props.graph
    const h = props.focus
    return {
      parents: parents(g, h),
      partners: unions(g, h)
        .map(u => ({ union: u, partner: partnerIn(u, h) }))
        .filter(x => x.partner && g.people.has(x.partner)) as { union: { handle: string }; partner: string }[],
      children: children(g, h),
      siblings: siblings(g, h),
      half: halfSiblings(g, h),
    }
  })

  const marriageOf = (union: string) => det()?.families.find(f => f.handle === union)?.marriage

  const story = createMemo(() => {
    const p = person()
    const parts: string[] = []
    const when = (d: string) => (!d ? '' : /^\d{3,4}$/.test(d) ? ` in ${d}` : /^\d/.test(d) ? ` on ${d}` : ` ${d}`)
    if (p.birth) parts.push(`Born${p.birth.place ? ` in ${p.birth.place}` : ''}${when(p.birth.date)}.`)
    const f = family()
    if (f.partners.length) {
      const first = f.partners[0]
      const m = marriageOf(first.union.handle)
      parts.push(`Married ${fullName(props.graph.people.get(first.partner)!)}${when(m?.date ?? '')}.`)
    }
    if (f.children.length) parts.push(`${f.children.length} ${f.children.length === 1 ? 'child' : 'children'}.`)
    if (p.death) parts.push(`Died${p.death.place ? ` in ${p.death.place}` : ''}${when(p.death.date)}.`)
    return parts.join(' ')
  })

  const editInitial = (): FormValues => {
    const p = person()
    const d = det()
    const raw = (idx: number | undefined) => {
      const ref = idx !== undefined && idx >= 0 ? d?.eventRefs[idx]?.ref : undefined
      return ref ? d?.rawEvents.find(e => e.handle === ref) : undefined
    }
    const b = raw(d?.birthIndex)
    const de = raw(d?.deathIndex)
    return {
      given: p.given,
      surname: p.surname,
      sex: p.sex,
      birthDate: b ? fromGramps(b.date) : emptyDate(),
      birthPlace: b?.place || null,
      deathDate: de ? fromGramps(de.date) : emptyDate(),
      deathPlace: de?.place || null,
    }
  }

  const addInitial = (rel: Relation): FormValues => {
    const p = person()
    const g = props.graph
    const pa = parents(g, p.handle)
    const hasFather = pa.some(h => g.people.get(h)?.sex === 'M')
    let surname = ''
    let sex: FormValues['sex'] = 'U'
    let familyValue: string | null = null
    if (rel === 'child') {
      const u = unions(g, p.handle)[0]
      familyValue = u?.handle ?? null
      const father = u?.father ? g.people.get(u.father) : p.sex === 'M' ? p : undefined
      surname = father?.surname ?? p.surname
    } else if (rel === 'parent') {
      sex = hasFather ? 'F' : 'M'
      surname = sex === 'M' ? p.surname : ''
    } else {
      sex = p.sex === 'M' ? 'F' : p.sex === 'F' ? 'M' : 'U'
    }
    return { given: '', surname, sex, birthDate: emptyDate(), birthPlace: null, deathDate: null, deathPlace: null, family: familyValue }
  }

  const familyOptions = () => {
    const g = props.graph
    const opts = unions(g, props.focus).map(u => {
      const partner = partnerIn(u, props.focus)
      return { value: u.handle, label: partner && g.people.has(partner) ? `With ${fullName(g.people.get(partner)!)}` : 'Without a second parent' }
    })
    return [...opts, { value: '', label: 'In a new family, other parent unknown' }]
  }

  const saveEdit = async (r: FormResult) => {
    await updatePerson(props.focus, { given: r.given, surname: r.surname, sex: r.sex, birth: r.birth, death: r.death })
    await props.onSaved([props.focus], `Saved ${[r.given, r.surname].filter(Boolean).join(' ')}`)
    setMode('view')
  }

  const saveAdd = (rel: Relation) => async (r: FormResult) => {
    const handle = await addRelative(props.graph, props.focus, rel, {
      given: r.given,
      surname: r.surname,
      sex: r.sex,
      birth: r.birth,
      family: r.family,
    })
    await props.onSaved([props.focus, handle], `Added ${[r.given, r.surname].filter(Boolean).join(' ')}`)
    setMode('view')
  }

  const Chips = (p: { label: string; people: string[]; note?: (h: string) => string | undefined }) => (
    <Show when={p.people.length}>
      <div class="chip-group">
        <h3>{p.label}</h3>
        <div class="chips">
          <For each={p.people}>
            {h => (
              <button type="button" class="chip" onClick={() => props.onGo(h)}>
                <span class="chip-name">{fullName(props.graph.people.get(h)!)}</span>
                <span class="chip-note">{p.note?.(h) ?? lifespan(props.graph.people.get(h)!)}</span>
              </button>
            )}
          </For>
        </div>
      </div>
    </Show>
  )

  return (
    <aside class="sheet" aria-label={`About ${fullName(person())}`}>
      <Show when={mode() === 'view'}>
        <header class="sheet-head">
          <Portrait person={person()} size={84} />
          <div>
            <h1>{fullName(person())}</h1>
            <p class="muted">{[lifespan(person()), person().birth?.place].filter(Boolean).join(' · ')}</p>
          </div>
        </header>
        <Show when={story()}>
          <p class="story">{story()}</p>
        </Show>
        <Show when={props.canEdit || props.canAdd}>
          <div class="sheet-actions">
            <Show when={props.canEdit}>
              <button type="button" class="primary" disabled={!det()} onClick={() => setMode('edit')}>
                Edit
              </button>
            </Show>
            <Show when={props.canAdd}>
              <button type="button" onClick={() => setMode('parent')}>Add parent</button>
              <button type="button" onClick={() => setMode('partner')}>Add partner</button>
              <button type="button" onClick={() => setMode('child')}>Add child</button>
            </Show>
          </div>
        </Show>

        <section>
          <h2>Life</h2>
          <Show when={det()} fallback={<p class="muted">{loadError() || 'Loading…'}</p>}>
            {d => (
              <Show when={d().events.length} fallback={<p class="muted">No events recorded.</p>}>
                <ol class="events">
                  <For each={d().events}>
                    {e => (
                      <li>
                        <span class="event-date">{e.date || '—'}</span>
                        <span>
                          <span class="event-type">{e.type}</span>
                          <Show when={e.role && e.role !== 'Primary'}>
                            <span class="muted"> ({e.role})</span>
                          </Show>
                          <Show when={e.place_name}>
                            <span class="muted"> · {e.place_name}</span>
                          </Show>
                        </span>
                      </li>
                    )}
                  </For>
                </ol>
              </Show>
            )}
          </Show>
        </section>

        <section>
          <h2>Family</h2>
          <Chips label="Parents" people={family().parents} />
          <Chips
            label={family().partners.length > 1 ? 'Partners' : 'Partner'}
            people={family().partners.map(x => x.partner)}
            note={h => {
              const u = family().partners.find(x => x.partner === h)
              const m = u && marriageOf(u.union.handle)
              return m?.date ? `married ${m.date}` : undefined
            }}
          />
          <Chips label="Children" people={family().children} />
          <Chips label="Siblings" people={family().siblings} />
          <Chips
            label="Half-siblings"
            people={family().half.map(x => x.handle)}
            note={h => {
              const via = props.graph.people.get(family().half.find(x => x.handle === h)?.via ?? '')
              return via ? `through ${via.given.split(' ')[0] || fullName(via)}` : undefined
            }}
          />
        </section>

        <Show when={det()?.notes.length}>
          <section>
            <h2>Notes</h2>
            <For each={det()!.notes}>{n => <p class="note">{n}</p>}</For>
          </section>
        </Show>

        <Show when={det()?.media.length}>
          <section>
            <h2>Photos and documents</h2>
            <div class="media">
              <For each={det()!.media}>
                {m => (
                  <figure>
                    <span class="media-thumb">
                      <img
                        alt={m.desc}
                        loading="lazy"
                        src={mediaUrl(`/api/media/${m.handle}/thumbnail/200?square=true`)}
                        onError={e => e.currentTarget.parentElement?.classList.add('missing')}
                      />
                    </span>
                    <figcaption>{m.desc}</figcaption>
                  </figure>
                )}
              </For>
            </div>
          </section>
        </Show>
      </Show>

      <Show when={mode() === 'edit'}>
        <PersonForm
          title={`Edit ${fullName(person())}`}
          submitLabel="Save"
          initial={editInitial()}
          showDeath
          onSave={saveEdit}
          onCancel={() => setMode('view')}
        />
      </Show>
      <For each={['parent', 'partner', 'child'] as Relation[]}>
        {rel => (
          <Show when={mode() === rel}>
            <PersonForm
              title={`Add a ${rel} of ${fullName(person())}`}
              submitLabel="Add"
              initial={addInitial(rel)}
              showDeath={false}
              familyOptions={rel === 'child' ? familyOptions() : undefined}
              onSave={saveAdd(rel)}
              onCancel={() => setMode('view')}
            />
          </Show>
        )}
      </For>
    </aside>
  )
}
