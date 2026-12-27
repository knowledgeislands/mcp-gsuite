/**
 * Validation for a Calendar event's `recurrence`: Google's list of RFC 5545
 * lines, each an `RRULE:`, `EXRULE:`, `RDATE` or `EXDATE` line (no `DTSTART`,
 * which Google takes from the event's start). Everything is checked here, so a
 * malformed rule is refused before Google is called rather than half-applied.
 */

/** Google caps nothing explicitly; this keeps a recurrence list readable. */
export const MAX_RECURRENCE_LINES = 20

const FREQS = new Set(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'])
const WEEKDAY = /^(MO|TU|WE|TH|FR|SA|SU)$/
const BYDAY_ITEM = /^(?:[+-]?(\d{1,2}))?(MO|TU|WE|TH|FR|SA|SU)$/
const BASIC_DATE = /^\d{8}$/
const BASIC_DATE_TIME = /^\d{8}T\d{6}Z?$/

/** Whether `YYYYMMDD` names a day that exists. */
const isBasicDate = (value: string): boolean => {
  if (!BASIC_DATE.test(value)) return false
  const y = Number(value.slice(0, 4))
  const mo = Number(value.slice(4, 6))
  const d = Number(value.slice(6, 8))
  const date = new Date(Date.UTC(y, mo - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d
}

/** Whether `YYYYMMDDTHHMMSS`, optionally ending `Z`, names a real moment. */
const isBasicDateTime = (value: string): boolean => {
  return (
    BASIC_DATE_TIME.test(value) &&
    isBasicDate(value.slice(0, 8)) &&
    Number(value.slice(9, 11)) <= 23 &&
    Number(value.slice(11, 13)) <= 59 &&
    Number(value.slice(13, 15)) <= 60
  )
}

/** Whether `tz` is an IANA time zone name this runtime knows, such as `Europe/London`. */
export const isTimeZone = (tz: string): boolean => {
  if (tz === '') return false
  try {
    return Intl.DateTimeFormat('en', { timeZone: tz }).resolvedOptions().timeZone !== ''
  } catch {
    return false
  }
}

/** A comma list of whole numbers, each within `min`..`max` in size, signed only when `signed`. */
const numberList =
  (min: number, max: number, signed: boolean) =>
  (value: string): boolean =>
    value.split(',').every((item) => {
      if (!(signed ? /^[+-]?\d{1,3}$/ : /^\d{1,3}$/).test(item)) return false
      const n = Math.abs(Number(item))
      return n >= min && n <= max
    })

const positiveInteger = (value: string): boolean => /^\d{1,6}$/.test(value) && Number(value) > 0

const RULE_PARTS = new Map<string, [check: (value: string) => boolean, expected: string]>([
  ['FREQ', [(v) => FREQS.has(v), 'DAILY, WEEKLY, MONTHLY or YEARLY']],
  ['UNTIL', [(v) => isBasicDate(v) || isBasicDateTime(v), 'a date (YYYYMMDD) or a UTC date-time (YYYYMMDDTHHMMSSZ)']],
  ['COUNT', [positiveInteger, 'a whole number above 0']],
  ['INTERVAL', [positiveInteger, 'a whole number above 0']],
  ['BYSECOND', [numberList(0, 60, false), 'a list of 0 to 60']],
  ['BYMINUTE', [numberList(0, 59, false), 'a list of 0 to 59']],
  ['BYHOUR', [numberList(0, 23, false), 'a list of 0 to 23']],
  [
    'BYDAY',
    [
      (v) =>
        v.split(',').every((item) => {
          const m = BYDAY_ITEM.exec(item)
          return m !== null && (m[1] === undefined || (Number(m[1]) >= 1 && Number(m[1]) <= 53))
        }),
      'a list of weekdays (MO to SU), each optionally after an ordinal from ±1 to ±53, as in 1MO or -1FR'
    ]
  ],
  ['BYMONTHDAY', [numberList(1, 31, true), 'a list of ±1 to ±31']],
  ['BYYEARDAY', [numberList(1, 366, true), 'a list of ±1 to ±366']],
  ['BYWEEKNO', [numberList(1, 53, true), 'a list of ±1 to ±53']],
  ['BYMONTH', [numberList(1, 12, false), 'a list of 1 to 12']],
  ['BYSETPOS', [numberList(1, 366, true), 'a list of ±1 to ±366']],
  ['WKST', [(v) => WEEKDAY.test(v), 'a weekday, MO to SU']]
])

const checkRule = (line: string, body: string): void => {
  const seen = new Set<string>()
  for (const part of body.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) throw new Error(`Recurrence line ${line}: each rule part must be KEY=VALUE; got "${part}".`)
    const key = part.slice(0, eq)
    const value = part.slice(eq + 1)
    const rule = RULE_PARTS.get(key)
    if (!rule) throw new Error(`Recurrence line ${line}: unknown rule part ${key}.`)
    if (seen.has(key)) throw new Error(`Recurrence line ${line}: ${key} appears more than once.`)
    if (!rule[0](value)) throw new Error(`Recurrence line ${line}: ${key} must be ${rule[1]}; got "${value}".`)
    seen.add(key)
  }
  if (!seen.has('FREQ')) throw new Error(`Recurrence line ${line}: a rule needs FREQ.`)
  if (seen.has('COUNT') && seen.has('UNTIL')) {
    throw new Error(`Recurrence line ${line}: a rule cannot have both COUNT and UNTIL.`)
  }
}

const DATE_LINE = /^(RDATE|EXDATE)((?:;[^;:]*)*):/

const checkDateLine = (line: string, head: string, values: string): void => {
  const params = new Map<string, string>()
  for (const param of head.split(';').slice(1)) {
    const eq = param.indexOf('=')
    const key = param.slice(0, Math.max(eq, 0))
    if (key !== 'VALUE' && key !== 'TZID') {
      throw new Error(`Recurrence line ${line}: unknown parameter ${key || param}; only VALUE and TZID are accepted.`)
    }
    if (params.has(key)) throw new Error(`Recurrence line ${line}: ${key} appears more than once.`)
    params.set(key, param.slice(eq + 1))
  }
  const valueType = params.get('VALUE') ?? 'DATE-TIME'
  if (valueType !== 'DATE' && valueType !== 'DATE-TIME') {
    throw new Error(`Recurrence line ${line}: VALUE must be DATE or DATE-TIME; got "${valueType}".`)
  }
  const tzid = params.get('TZID')
  if (tzid !== undefined && !isTimeZone(tzid)) {
    throw new Error(`Recurrence line ${line}: TZID "${tzid}" is not a known IANA time zone.`)
  }
  if (tzid !== undefined && valueType === 'DATE') {
    throw new Error(`Recurrence line ${line}: TZID applies only to date-times, not VALUE=DATE.`)
  }
  for (const value of values.split(',')) {
    if (valueType === 'DATE' && !isBasicDate(value)) {
      throw new Error(`Recurrence line ${line}: VALUE=DATE needs dates (YYYYMMDD); got "${value}".`)
    }
    if (valueType === 'DATE-TIME' && !isBasicDateTime(value)) {
      throw new Error(
        `Recurrence line ${line}: needs date-times (YYYYMMDDTHHMMSS, ending Z for UTC), or VALUE=DATE for dates; got "${value}".`
      )
    }
    if (tzid !== undefined && value.endsWith('Z')) {
      throw new Error(`Recurrence line ${line}: TZID cannot apply to a UTC time ending Z.`)
    }
  }
}

/**
 * Validate a recurrence and return Google's list of lines. A single string
 * that starts `FREQ=` is taken as one RRULE body, so `FREQ=YEARLY` works alone.
 */
export const parseRecurrence = (input: string | string[]): string[] => {
  const raw = typeof input === 'string' ? [input] : input
  if (raw.length > MAX_RECURRENCE_LINES) {
    throw new Error(`At most ${MAX_RECURRENCE_LINES} recurrence lines are allowed; got ${raw.length}.`)
  }
  const lines = raw.map((item) => {
    const line = item.trim()
    return line.startsWith('FREQ=') ? `RRULE:${line}` : line
  })
  for (const line of lines) {
    if (/[\r\n]/.test(line)) throw new Error('Each recurrence line must be one line; pass several lines as a list.')
    if (line.startsWith('RRULE:') || line.startsWith('EXRULE:')) {
      checkRule(line, line.slice(line.indexOf(':') + 1))
      continue
    }
    if (!DATE_LINE.test(line)) {
      throw new Error(
        `Recurrence line ${JSON.stringify(line)} must start with RRULE:, EXRULE:, RDATE or EXDATE (or be a bare FREQ=… rule).`
      )
    }
    // The parameters hold no colon, so the first one ends the line's head.
    const colon = line.indexOf(':')
    checkDateLine(line, line.slice(0, colon), line.slice(colon + 1))
  }
  if (!lines.some((line) => line.startsWith('RRULE:') || line.startsWith('RDATE'))) {
    throw new Error('A recurrence needs at least one RRULE or RDATE line to repeat at all.')
  }
  return lines
}

interface ValueKind {
  kind: 'date' | 'dateTime'
  /** A timed UNTIL without `Z`, which RFC 5545 forbids beside a zoned start. */
  floatingUntil: boolean
}

/** The value kinds a validated line carries: its UNTIL, or its RDATE or EXDATE values. */
const valueKinds = (line: string): ValueKind[] => {
  const colon = line.indexOf(':')
  const head = line.slice(0, colon)
  if (head === 'RRULE' || head === 'EXRULE') {
    const until = /(?:^|;)UNTIL=([^;]+)/.exec(line.slice(colon + 1))?.[1]
    if (until === undefined) return []
    const date = BASIC_DATE.test(until)
    return [{ kind: date ? 'date' : 'dateTime', floatingUntil: !date && !until.endsWith('Z') }]
  }
  return [{ kind: head.split(';').includes('VALUE=DATE') ? 'date' : 'dateTime', floatingUntil: false }]
}

/**
 * Refuse a validated recurrence whose UNTIL, RDATE or EXDATE values are the
 * other kind from the event's start: an all-day series repeats by dates, a
 * timed one by date-times, and a timed UNTIL must be in UTC.
 */
export const checkRecurrenceKind = (lines: string[], kind: 'date' | 'dateTime'): void => {
  for (const value of lines.flatMap(valueKinds)) {
    if (value.kind !== kind) {
      throw new Error(
        kind === 'date'
          ? 'An all-day event repeats by dates: UNTIL, RDATE and EXDATE must be dates (YYYYMMDD, with VALUE=DATE on RDATE and EXDATE).'
          : 'A timed event repeats by date-times: UNTIL, RDATE and EXDATE must be date-times (YYYYMMDDTHHMMSS), not dates.'
      )
    }
    if (value.floatingUntil) {
      throw new Error('UNTIL in a timed event must be in UTC, ending Z (e.g. 20271231T235959Z).')
    }
  }
}
