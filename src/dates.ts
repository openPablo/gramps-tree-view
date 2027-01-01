export type DateKind = 'exact' | 'about' | 'before' | 'after'

export interface GrampsDate {
  _class?: 'Date'
  calendar?: number
  dateval: (number | boolean)[]
  modifier: number
  quality: number
  text?: string
  newyear?: number
  sortval?: number
  year?: number
}

export interface DateInput {
  kind: DateKind
  day: string
  month: string
  year: string
}

const KIND_MODIFIER: Record<DateKind, number> = { exact: 0, before: 1, after: 2, about: 3 }
const MODIFIER_KIND: Record<number, DateKind> = { 0: 'exact', 1: 'before', 2: 'after', 3: 'about' }

export const emptyDate = (): DateInput => ({ kind: 'exact', day: '', month: '', year: '' })

export function isEmptyDate(d: DateInput) {
  return !d.day && !d.month && !d.year
}

/** Dates this editor can't represent (ranges, spans, text-only) return null and are left untouched. */
export function fromGramps(date: GrampsDate | null | undefined): DateInput | null {
  if (!date) return emptyDate()
  const kind = MODIFIER_KIND[date.modifier]
  if (!kind || date.dateval.length > 4) return null
  const [day, month, year] = date.dateval as number[]
  return { kind, day: day ? String(day) : '', month: month ? String(month) : '', year: year ? String(year) : '' }
}

export function toGramps(input: DateInput, base?: GrampsDate | null): GrampsDate {
  const n = (s: string) => (s.trim() ? Number(s) : 0)
  const empty = isEmptyDate(input)
  return {
    ...(base ?? {}),
    _class: 'Date',
    calendar: base?.calendar ?? 0,
    modifier: empty ? 0 : KIND_MODIFIER[input.kind],
    quality: base?.quality ?? 0,
    dateval: [n(input.day), n(input.month), n(input.year), false],
    text: '',
  }
}

export function validateDate(d: DateInput): string | null {
  if (isEmptyDate(d)) return null
  const y = Number(d.year)
  const m = d.month ? Number(d.month) : 0
  const day = d.day ? Number(d.day) : 0
  if (!d.year || !Number.isInteger(y)) return 'Enter a year'
  if (!Number.isInteger(m) || m < 0 || m > 12) return 'Month must be 1 to 12'
  if (!Number.isInteger(day) || day < 0 || day > 31) return 'Day must be 1 to 31'
  if (day && !m) return 'Add a month to go with the day'
  return null
}
