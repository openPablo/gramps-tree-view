import type { DateInput, DateKind } from '../dates'

const KINDS: [DateKind, string][] = [
  ['exact', 'On'],
  ['about', 'About'],
  ['before', 'Before'],
  ['after', 'After'],
]

export default function DateField(props: { id: string; label: string; value: DateInput; onChange: (d: DateInput) => void }) {
  const set = (patch: Partial<DateInput>) => props.onChange({ ...props.value, ...patch })
  return (
    <fieldset class="date-field">
      <legend>{props.label}</legend>
      <div class="date-row">
        <label class="visually-hidden" for={`${props.id}-kind`}>
          Precision
        </label>
        <select id={`${props.id}-kind`} value={props.value.kind} onChange={e => set({ kind: e.currentTarget.value as DateKind })}>
          {KINDS.map(([k, label]) => (
            <option value={k}>{label}</option>
          ))}
        </select>
        <label class="date-part">
          <span class="visually-hidden">Day</span>
          <input inputmode="numeric" placeholder="Day" value={props.value.day} onInput={e => set({ day: e.currentTarget.value })} />
        </label>
        <label class="date-part">
          <span class="visually-hidden">Month</span>
          <input inputmode="numeric" placeholder="Month" value={props.value.month} onInput={e => set({ month: e.currentTarget.value })} />
        </label>
        <label class="date-part year">
          <span class="visually-hidden">Year</span>
          <input inputmode="numeric" placeholder="Year" value={props.value.year} onInput={e => set({ year: e.currentTarget.value })} />
        </label>
      </div>
    </fieldset>
  )
}
