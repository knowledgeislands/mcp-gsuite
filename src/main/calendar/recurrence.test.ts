import { describe, expect, it } from 'vitest'
import { checkRecurrenceKind, isTimeZone, MAX_RECURRENCE_LINES, parseRecurrence } from './recurrence.js'

describe('parseRecurrence', () => {
  it('turns a bare RRULE body into one RRULE line', () => {
    expect(parseRecurrence('FREQ=MONTHLY;BYMONTHDAY=1')).toEqual(['RRULE:FREQ=MONTHLY;BYMONTHDAY=1'])
    expect(parseRecurrence(' FREQ=YEARLY ')).toEqual(['RRULE:FREQ=YEARLY'])
  })

  it('accepts Google’s recurrence list: RRULE, EXRULE, RDATE and EXDATE lines', () => {
    const lines = [
      'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,-1FR;WKST=MO;UNTIL=20271231T235959Z',
      'EXRULE:FREQ=MONTHLY;BYDAY=1MO;COUNT=3',
      'RDATE;TZID=Europe/London:20270105T100000,20270106T100000',
      'EXDATE:20270112T100000Z',
      'RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=30;BYSECOND=0;BYSETPOS=-1;BYMONTH=1,12;BYYEARDAY=-366;BYWEEKNO=53',
      'RDATE;VALUE=DATE:20270101',
      'EXDATE;VALUE=DATE-TIME:20270101T100000'
    ]
    expect(parseRecurrence(lines)).toEqual(lines)
  })

  it('needs an RRULE or RDATE to repeat at all', () => {
    expect(() => parseRecurrence(['EXDATE:20270112T100000Z'])).toThrow(/at least one RRULE or RDATE/)
    expect(() => parseRecurrence([])).toThrow(/at least one RRULE or RDATE/)
  })

  it(`refuses more than ${MAX_RECURRENCE_LINES} lines`, () => {
    const lines = Array.from({ length: MAX_RECURRENCE_LINES + 1 }, () => 'RRULE:FREQ=DAILY')
    expect(() => parseRecurrence(lines)).toThrow(/At most/)
  })

  it.each([
    ['an unknown line', 'DTSTART:20270101T100000Z', /must start with RRULE:, EXRULE:, RDATE or EXDATE/],
    ['a newline', 'RRULE:FREQ=DAILY\nRRULE:FREQ=WEEKLY', /one line/],
    ['a rule without FREQ', 'RRULE:COUNT=3', /needs FREQ/],
    ['a sub-daily FREQ', 'RRULE:FREQ=HOURLY', /FREQ must be/],
    ['an unknown rule part', 'RRULE:FREQ=DAILY;BYEASTER=1', /unknown rule part BYEASTER/],
    ['a malformed rule part', 'RRULE:FREQ=DAILY;COUNT', /KEY=VALUE/],
    ['a repeated rule part', 'RRULE:FREQ=DAILY;FREQ=WEEKLY', /more than once/],
    ['COUNT with UNTIL', 'RRULE:FREQ=DAILY;COUNT=2;UNTIL=20270101', /both COUNT and UNTIL/],
    ['a zero COUNT', 'RRULE:FREQ=DAILY;COUNT=0', /COUNT must be/],
    ['a zero INTERVAL', 'RRULE:FREQ=DAILY;INTERVAL=0', /INTERVAL must be/],
    ['an impossible UNTIL date', 'RRULE:FREQ=DAILY;UNTIL=20270230', /UNTIL must be/],
    ['a malformed UNTIL', 'RRULE:FREQ=DAILY;UNTIL=tomorrow', /UNTIL must be/],
    ['a bad BYDAY', 'RRULE:FREQ=WEEKLY;BYDAY=MONDAY', /BYDAY/],
    ['an out-of-range ordinal BYDAY', 'RRULE:FREQ=MONTHLY;BYDAY=54MO', /BYDAY/],
    ['a zero BYMONTHDAY', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=0', /BYMONTHDAY/],
    ['a 32nd BYMONTHDAY', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=32', /BYMONTHDAY/],
    ['a negative BYMONTH', 'RRULE:FREQ=YEARLY;BYMONTH=-1', /BYMONTH/],
    ['a 13th BYMONTH', 'RRULE:FREQ=YEARLY;BYMONTH=13', /BYMONTH/],
    ['an empty list item', 'RRULE:FREQ=YEARLY;BYMONTH=1,', /BYMONTH/],
    ['a 24th BYHOUR', 'RRULE:FREQ=DAILY;BYHOUR=24', /BYHOUR/],
    ['a bad WKST', 'RRULE:FREQ=WEEKLY;WKST=XX', /WKST/],
    ['an RDATE without a value', 'RDATE;VALUE=DATE:', /RDATE/],
    ['an RDATE period', 'RDATE;VALUE=PERIOD:20270101T100000Z/PT1H', /VALUE must be DATE or DATE-TIME/],
    ['an unknown parameter', 'EXDATE;X-FOO=1:20270101T100000Z', /unknown parameter X-FOO/],
    ['a parameter without a value', 'EXDATE;FOO:20270101T100000Z', /unknown parameter FOO/],
    ['a repeated parameter', 'EXDATE;TZID=UTC;TZID=UTC:20270101T100000', /more than once/],
    ['an unknown time zone', 'EXDATE;TZID=Mars/Olympus:20270101T100000', /not a known IANA time zone/],
    ['a date under VALUE=DATE-TIME', 'EXDATE:20270101', /date-time/],
    ['a date-time under VALUE=DATE', 'EXDATE;VALUE=DATE:20270101T100000Z', /VALUE=DATE needs dates/],
    ['TZID beside VALUE=DATE', 'EXDATE;VALUE=DATE;TZID=UTC:20270101', /TZID/],
    ['TZID beside a UTC time', 'EXDATE;TZID=UTC:20270101T100000Z', /TZID/],
    ['an impossible date-time', 'EXDATE:20270101T250000Z', /date-time/],
    ['an impossible date', 'RDATE;VALUE=DATE:20271301', /VALUE=DATE needs dates/]
  ])('refuses %s', (_label, line, message) => {
    expect(() => parseRecurrence([line, 'RRULE:FREQ=DAILY'])).toThrow(message)
  })
})

describe('checkRecurrenceKind', () => {
  it('ignores a rule with no UNTIL', () => {
    expect(() => checkRecurrenceKind(['RRULE:FREQ=WEEKLY;COUNT=2'], 'date')).not.toThrow()
  })

  it('accepts dates in an all-day series and date-times in a timed one', () => {
    expect(() =>
      checkRecurrenceKind(['RRULE:FREQ=YEARLY;UNTIL=20301231', 'EXDATE;VALUE=DATE:20270101'], 'date')
    ).not.toThrow()
    expect(() =>
      checkRecurrenceKind(['RRULE:FREQ=MONTHLY;UNTIL=20301231T100000Z', 'EXDATE:20270101T100000Z'], 'dateTime')
    ).not.toThrow()
  })

  it('refuses a date-time UNTIL or exception in an all-day series', () => {
    expect(() => checkRecurrenceKind(['RRULE:FREQ=YEARLY;UNTIL=20301231T000000Z'], 'date')).toThrow(
      /all-day event.*dates/
    )
  })

  it('refuses a date UNTIL or exception in a timed series', () => {
    expect(() => checkRecurrenceKind(['RRULE:FREQ=DAILY', 'EXDATE;VALUE=DATE:20270101'], 'dateTime')).toThrow(
      /timed event.*date-times/
    )
  })

  it('refuses a timed UNTIL that is not in UTC', () => {
    expect(() => checkRecurrenceKind(['RRULE:FREQ=DAILY;UNTIL=20301231T100000'], 'dateTime')).toThrow(/UTC/)
  })
})

describe('isTimeZone', () => {
  it('knows IANA names and refuses others', () => {
    expect(isTimeZone('Europe/London')).toBe(true)
    expect(isTimeZone('UTC')).toBe(true)
    expect(isTimeZone('Mars/Olympus')).toBe(false)
    expect(isTimeZone('')).toBe(false)
  })
})
