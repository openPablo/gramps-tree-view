import { createMemo, createSignal, For, Show } from 'solid-js'
import { fullName, type Graph, lifespan, searchPeople } from '../graph'

export default function Search(props: { graph: Graph; onPick: (handle: string) => void; inputRef?: (el: HTMLInputElement) => void }) {
  const [query, setQuery] = createSignal('')
  const [active, setActive] = createSignal(0)
  const [open, setOpen] = createSignal(false)
  const results = createMemo(() => searchPeople(props.graph, query()))

  const pick = (handle: string) => {
    setQuery('')
    setOpen(false)
    props.onPick(handle)
  }

  const onKey = (e: KeyboardEvent) => {
    const list = results()
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive(i => Math.min(list.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive(i => Math.max(0, i - 1))
    } else if (e.key === 'Enter' && list[active()]) {
      e.preventDefault()
      pick(list[active()].handle)
    } else if (e.key === 'Escape') {
      setQuery('')
      ;(e.currentTarget as HTMLInputElement).blur()
    }
  }

  return (
    <div class="search">
      <label class="visually-hidden" for="search">
        Search people
      </label>
      <input
        id="search"
        ref={el => props.inputRef?.(el)}
        type="search"
        autocomplete="off"
        placeholder={`Search ${props.graph.people.size} people`}
        value={query()}
        onInput={e => {
          setQuery(e.currentTarget.value)
          setActive(0)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKey}
        role="combobox"
        aria-expanded={open() && results().length > 0 ? "true" : "false"}
        aria-controls="search-results"
      />
      <Show when={open() && results().length > 0}>
        <ul class="search-results" id="search-results" role="listbox">
          <For each={results()}>
            {(p, i) => (
              <li role="option" aria-selected={i() === active() ? "true" : "false"}>
                <button type="button" class={{ active: i() === active() }} onMouseDown={e => e.preventDefault()} onClick={() => pick(p.handle)}>
                  <span class="name">{fullName(p)}</span>
                  <span class="muted">{[lifespan(p), p.birth?.place].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}
