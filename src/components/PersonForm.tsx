import { createSignal, createStore, For, onSettled, Show } from 'solid-js'
import { type DateInput, validateDate } from '../dates'
import { type EventInput, type PlaceOption, places } from '../edit'
import type { Sex } from '../graph'
import DateField from './DateField'

export interface FormValues {
  given: string
  surname: string
  sex: Sex
  birthDate: DateInput | null
  birthPlace: string | null
  deathDate: DateInput | null
  deathPlace: string | null
  family?: string | null
}

export interface FormResult {
  given: string
  surname: string
  sex: Sex
  birth: EventInput | null
  death: EventInput | null
  family?: string | null
}

interface Props {
  title: string
  submitLabel: string
  initial: FormValues
  showDeath: boolean
  familyOptions?: { value: string; label: string }[]
  onSave: (r: FormResult) => Promise<void>
  onCancel: () => void
}

let formCount = 0

const emptyValues: FormValues = {
  given: '',
  surname: '',
  sex: 'U',
  birthDate: null,
  birthPlace: null,
  deathDate: null,
  deathPlace: null,
  family: null,
}

export default function PersonForm(props: Props) {
  const id = `pf${++formCount}`
  const [v, setV] = createStore(
    () => ({ ...props.initial, birthPlaceText: '', deathPlaceText: '' }),
    { ...emptyValues, birthPlaceText: '', deathPlaceText: '' },
  )
  const [placeList, setPlaceList] = createSignal<PlaceOption[]>([])
  const [error, setError] = createSignal('')
  const [busy, setBusy] = createSignal(false)

  onSettled(() => {
    places()
      .then(list => {
        setPlaceList(list)
        const name = (h: string | null) => list.find(p => p.handle === h)?.name ?? ''
        setV(s => {
          s.birthPlaceText = name(props.initial.birthPlace)
          s.deathPlaceText = name(props.initial.deathPlace)
        })
      })
      .catch(() => setError('Could not load the list of places.'))
  })

  const placeHandle = (text: string): string | null | undefined => {
    if (!text.trim()) return null
    return placeList().find(p => p.name === text.trim())?.handle
  }

  const submit = async (e: SubmitEvent) => {
    e.preventDefault()
    setError('')
    if (!v.given.trim() && !v.surname.trim()) return setError('Enter at least a given name or a surname.')
    for (const [label, d] of [
      ['Birth', v.birthDate],
      ['Death', v.deathDate],
    ] as const) {
      const msg = d && validateDate(d)
      if (msg) return setError(`${label} date: ${msg}`)
    }
    const bp = placeHandle(v.birthPlaceText)
    const dp = placeHandle(v.deathPlaceText)
    if (bp === undefined || dp === undefined) {
      return setError('Pick places from the list. New places can be added in Gramps Web for now.')
    }
    setBusy(true)
    try {
      await props.onSave({
        given: v.given,
        surname: v.surname,
        sex: v.sex,
        birth: v.birthDate ? { date: { ...v.birthDate }, place: bp } : null,
        death: props.showDeath && v.deathDate ? { date: { ...v.deathDate }, place: dp } : null,
        family: v.family,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <form class="person-form" onSubmit={submit}>
      <h2>{props.title}</h2>
      <div class="form-grid">
        <label>
          <span>Given names</span>
          <input value={v.given} onInput={e => setV(s => void (s.given = e.currentTarget.value))} />
        </label>
        <label>
          <span>Surname</span>
          <input value={v.surname} onInput={e => setV(s => void (s.surname = e.currentTarget.value))} />
        </label>
      </div>
      <fieldset class="sex-field">
        <legend>Sex</legend>
        <For each={[['F', 'Female'], ['M', 'Male'], ['U', 'Unknown']] as [Sex, string][]}>
          {opt => (
            <label class="radio">
              <input
                type="radio"
                name={`${id}-sex`}
                checked={v.sex === opt[0]}
                onChange={() => setV(s => void (s.sex = opt[0]))}
              />
              {opt[1]}
            </label>
          )}
        </For>
      </fieldset>
      <Show when={props.familyOptions}>
        {opts => (
          <label>
            <span>Family</span>
            <select value={v.family ?? ''} onChange={e => setV(s => void (s.family = e.currentTarget.value || null))}>
              <For each={opts()}>{o => <option value={o.value}>{o.label}</option>}</For>
            </select>
          </label>
        )}
      </Show>
      <Show
        when={v.birthDate}
        fallback={<p class="muted small">The birth date is a range or free text. Edit it in Gramps Web.</p>}
      >
        {d => <DateField id={`${id}-birth`} label="Birth" value={d()} onChange={nd => setV(s => void Object.assign(s.birthDate!, nd))} />}
      </Show>
      <label>
        <span>Birth place</span>
        <input list={`${id}-places`} value={v.birthPlaceText} onInput={e => setV(s => void (s.birthPlaceText = e.currentTarget.value))} />
      </label>
      <Show when={props.showDeath}>
        <Show
          when={v.deathDate}
          fallback={<p class="muted small">The death date is a range or free text. Edit it in Gramps Web.</p>}
        >
          {d => <DateField id={`${id}-death`} label="Death" value={d()} onChange={nd => setV(s => void Object.assign(s.deathDate!, nd))} />}
        </Show>
        <label>
          <span>Death place</span>
          <input list={`${id}-places`} value={v.deathPlaceText} onInput={e => setV(s => void (s.deathPlaceText = e.currentTarget.value))} />
        </label>
      </Show>
      <datalist id={`${id}-places`}>
        <For each={placeList()}>{p => <option value={p.name} />}</For>
      </datalist>
      <Show when={error()}>
        <p class="error" role="alert">
          {error()}
        </p>
      </Show>
      <div class="form-actions">
        <button class="primary" type="submit" disabled={busy()}>
          {busy() ? 'Saving…' : props.submitLabel}
        </button>
        <button type="button" onClick={() => props.onCancel()} disabled={busy()}>
          Cancel
        </button>
      </div>
    </form>
  )
}
