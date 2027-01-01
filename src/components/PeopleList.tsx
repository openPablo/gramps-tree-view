import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { dateKey, deceased, fullName, type Graph, lifespan, norm, type Person } from '../graph'

type Column = 'name' | 'birth' | 'death' | 'id'

interface Props {
  graph: Graph
  focus: string | null
  onPick: (handle: string) => void
}

const byName = (a: Person, b: Person) =>
  a.surname.localeCompare(b.surname) || a.given.localeCompare(b.given) || a.id.localeCompare(b.id)

function byDate(key: (p: Person) => number | null) {
  return (a: Person, b: Person) => {
    const x = key(a)
    const y = key(b)
    if (x === y) return byName(a, b)
    if (x === null) return 1
    if (y === null) return -1
    return x - y
  }
}

const compare: Record<Column, (a: Person, b: Person) => number> = {
  name: byName,
  birth: byDate(p => dateKey(p.birth)),
  death: byDate(p => dateKey(p.death)),
  id: (a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }),
}

export default function PeopleList(props: Props) {
  const [filter, setFilter] = createSignal('')
  const [sort, setSort] = createSignal<{ col: Column; asc: boolean }>({ col: 'name', asc: true })
  const rows = new Map<string, HTMLTableRowElement>()

  const haystacks = createMemo(() => {
    const out = new Map<string, string>()
    for (const p of props.graph.people.values()) {
      out.set(p.handle, norm([p.given, p.surname, p.id, p.birth?.date, p.birth?.place, p.death?.date, p.death?.place].join(' ')))
    }
    return out
  })

  const people = createMemo(() => {
    const tokens = norm(filter()).split(/\s+/).filter(Boolean)
    const hay = haystacks()
    const list = [...props.graph.people.values()].filter(p => tokens.every(t => hay.get(p.handle)!.includes(t)))
    const { col, asc } = sort()
    const cmp = compare[col]
    // Undated people stay at the bottom in both directions.
    list.sort((a, b) => {
      const c = cmp(a, b)
      if (col === 'birth' || col === 'death') {
        const ka = dateKey(col === 'birth' ? a.birth : a.death)
        const kb = dateKey(col === 'birth' ? b.birth : b.death)
        if ((ka === null) !== (kb === null)) return c
      }
      return asc ? c : -c
    })
    return list
  })

  const sortBy = (col: Column) => setSort(s => (s.col === col ? { col, asc: !s.asc } : { col, asc: true }))
  const ariaSort = (col: Column) => (sort().col === col ? (sort().asc ? 'ascending' : 'descending') : 'none')

  const reveal = (handle: string | null, block: ScrollLogicalPosition) => rows.get(handle ?? '')?.scrollIntoView({ block })

  const step = (by: number) => {
    const list = people()
    if (!list.length) return
    const i = list.findIndex(p => p.handle === props.focus)
    const next = list[i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + by))]
    props.onPick(next.handle)
    rows.get(next.handle)?.querySelector('button')?.focus()
  }

  onSettled(() => {
    reveal(props.focus, 'center')
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return
      const t = e.target
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable], .sheet form')) return
      const by = ({ ArrowUp: -1, ArrowDown: 1, PageUp: -10, PageDown: 10 } as Record<string, number>)[e.key]
      if (!by) return
      e.preventDefault()
      step(by)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  createEffect(
    () => props.focus,
    f => {
      const id = requestAnimationFrame(() => reveal(f, 'nearest'))
      return () => cancelAnimationFrame(id)
    },
  )

  const place = (p: string | undefined) => (p ? <span class="muted">{p}</span> : null)

  return (
    <div class="people-list">
      <div class="people-list-tools">
        <label class="visually-hidden" for="people-filter">
          Filter people
        </label>
        <input
          id="people-filter"
          type="search"
          autocomplete="off"
          placeholder="Filter by name, place, year or ID"
          value={filter()}
          onInput={e => setFilter(e.currentTarget.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') setFilter('')
          }}
        />
        <span class="muted small" role="status">
          {people().length === props.graph.people.size
            ? `${people().length} people`
            : `${people().length} of ${props.graph.people.size} people`}
        </span>
      </div>
      <div class="people-list-body">
        <table>
          <thead>
            <tr>
              <For each={[['name', 'Name'], ['birth', 'Born'], ['death', 'Died'], ['id', 'ID']] as [Column, string][]}>
                {([col, label]) => (
                  <th scope="col" class={`col-${col}`} aria-sort={ariaSort(col)}>
                    <button type="button" onClick={() => sortBy(col)}>
                      {label}
                      <span class="sort-mark" aria-hidden="true">
                        {sort().col === col ? (sort().asc ? '▲' : '▼') : ''}
                      </span>
                    </button>
                  </th>
                )}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={people()} keyed={p => p.handle}>
              {p => (
                <tr
                  ref={el => rows.set(p().handle, el)}
                  class={{ current: p().handle === props.focus }}
                  aria-current={p().handle === props.focus ? 'true' : undefined}
                  onClick={() => props.onPick(p().handle)}
                >
                  <td class="col-name">
                    <button type="button" class="person-link" onClick={e => (e.stopPropagation(), props.onPick(p().handle))}>
                      {fullName(p())}
                      <Show when={deceased(p())}>
                        <span class="dagger" title="Deceased">
                          <span aria-hidden="true">†</span>
                          <span class="visually-hidden">, deceased</span>
                        </span>
                      </Show>
                    </button>
                    <span class="years muted">{lifespan(p())}</span>
                  </td>
                  <td class="col-birth">
                    {p().birth?.date}
                    {place(p().birth?.place)}
                  </td>
                  <td class="col-death">
                    {p().death?.date}
                    {place(p().death?.place)}
                  </td>
                  <td class="col-id muted">{p().id}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
        <Show when={!people().length}>
          <p class="people-list-empty muted">Nobody matches “{filter()}”.</p>
        </Show>
      </div>
    </div>
  )
}
