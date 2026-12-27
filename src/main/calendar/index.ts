/**
 * Calendar operations against the Calendar v3 API. Each entry point takes the
 * loaded `Config` as its first argument and obtains an authenticated Calendar
 * client via `calendarService(cfg.auth)`.
 */
import type { calendar_v3 } from 'googleapis'
import type { Config } from '../../config/index.js'
import { errorResult, jsonResult } from '../../utils/results.js'
import { calendarService } from '../google-client/index.js'
import { checkRecurrenceKind, isTimeZone, parseRecurrence } from './recurrence.js'

export { MAX_RECURRENCE_LINES } from './recurrence.js'

/**
 * Project a Calendar event down to the fields the tools return. `start`/`end`
 * collapse the API's `{dateTime}` / all-day `{date}` alternatives to a single
 * string, and `allDay` says which one it was; `showAs` reads `transparency`,
 * which Google omits for a busy event, its default; `location` appears only
 * when the event has one. A series carries its `recurrence` lines and the time
 * zone it repeats in; one occurrence of a series carries `recurringEventId`,
 * the series' own id.
 */
const trimEvent = (e: calendar_v3.Schema$Event) => ({
  eventId: e.id ?? '',
  summary: e.summary ?? '',
  start: e.start?.dateTime ?? e.start?.date ?? '',
  end: e.end?.dateTime ?? e.end?.date ?? '',
  allDay: Boolean(e.start?.date),
  status: e.status ?? '',
  showAs: e.transparency === 'transparent' ? ('free' as const) : ('busy' as const),
  ...(e.location ? { location: e.location } : {}),
  ...(e.recurrence?.length ? { recurrence: e.recurrence } : {}),
  ...(e.recurringEventId ? { recurringEventId: e.recurringEventId } : {}),
  ...(e.start?.timeZone ? { timeZone: e.start.timeZone } : {})
})

export const listCalendars = async (cfg: Config) => {
  try {
    const calendar = calendarService(cfg.auth)
    const res = await calendar.calendarList.list()
    const calendars = (res.data.items ?? []).map((c) => ({
      id: c.id ?? '',
      summary: c.summary ?? '',
      ...(c.primary ? { primary: true } : {})
    }))
    // Wrapped in an object (not a bare array) so structuredContent is a valid
    // JSON object per the MCP spec, matching the outputSchema.
    return jsonResult({ calendars })
  } catch (err) {
    return errorResult('listing calendars', err)
  }
}

export const listEvents = async (
  cfg: Config,
  {
    calendarId,
    timeMin,
    timeMax,
    query,
    maxResults
  }: { calendarId?: string; timeMin?: string; timeMax?: string; query?: string; maxResults?: number }
) => {
  try {
    const calendar = calendarService(cfg.auth)
    // singleEvents expands recurring series into instances, which is what
    // orderBy=startTime requires — and what callers scanning a window want.
    const res = await calendar.events.list({
      calendarId: calendarId ?? 'primary',
      timeMin,
      timeMax,
      q: query,
      maxResults,
      singleEvents: true,
      orderBy: 'startTime'
    })
    const events = (res.data.items ?? []).map(trimEvent)
    return jsonResult({ events })
  } catch (err) {
    return errorResult('listing events', err)
  }
}

export const getEvent = async (cfg: Config, { calendarId, eventId }: { calendarId?: string; eventId: string }) => {
  try {
    const calendar = calendarService(cfg.auth)
    const res = await calendar.events.get({ calendarId: calendarId ?? 'primary', eventId })
    return jsonResult({
      ...trimEvent(res.data),
      description: res.data.description ?? '',
      attendees: (res.data.attendees ?? []).map((a) => a.email ?? ''),
      reminders: {
        useDefault: res.data.reminders?.useDefault ?? true,
        overrides: (res.data.reminders?.overrides ?? []).map((o) => ({
          method: o.method ?? '',
          minutes: o.minutes ?? 0
        }))
      }
    })
  } catch (err) {
    return errorResult('getting event', err)
  }
}

/**
 * The server is draft-only, so no calendar write may notify anyone. Every write
 * passes `sendUpdates: 'none'`, and because Google documents that some emails
 * may still be sent and that a guest's calendar shows the change regardless,
 * the writes also stay off meetings altogether: an event is created without
 * guests, and an update or delete is refused for any event that has attendees
 * or that this calendar did not organise.
 */
const NO_UPDATES = { sendUpdates: 'none' } as const

export const ATTENDEES_REFUSED =
  'Attendees are not supported: this server never sends calendar invitations. Create the event without attendees and invite people from Google Calendar.'

const isMeeting = (event: calendar_v3.Schema$Event): boolean =>
  event.organizer?.self !== true || (event.attendees?.length ?? 0) > 0

const meetingRefused = (eventId: string, event: calendar_v3.Schema$Event, verb: string) =>
  new Error(
    `Refused: event ${eventId} ("${event.summary ?? ''}") is a meeting, and ${verb} it would notify its attendees or organiser. This server never sends; change it in Google Calendar instead.`
  )

/** How the event shows on the calendar: Google's `transparency`. */
export type ShowAs = 'free' | 'busy'

const TRANSPARENCY: Record<ShowAs, string> = { free: 'transparent', busy: 'opaque' }

export type ReminderMethod = 'popup' | 'email'

export interface RemindersInput {
  useDefault?: boolean
  overrides?: { method: ReminderMethod; minutes: number }[]
}

/** The Calendar API's limits on per-event reminder overrides. */
export const MAX_REMINDER_OVERRIDES = 5
export const MAX_REMINDER_MINUTES = 40320

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const RFC3339_DATE_TIME = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)?$/i

/** Whether a `YYYY-MM-DD` string (shape already checked) names a day that exists. */
const isRealDate = (value: string): boolean => {
  const y = Number(value.slice(0, 4))
  const mo = Number(value.slice(5, 7))
  const d = Number(value.slice(8, 10))
  const date = new Date(Date.UTC(y, mo - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d
}

/**
 * One event boundary: a bare ISO date is an all-day boundary (the API's
 * `{date}`), anything else must be an RFC 3339 timestamp (`{dateTime}`), its
 * offset optional so the calendar's own timezone can apply.
 */
interface Boundary {
  kind: 'date' | 'dateTime'
  value: string
  /** Whether a timestamp carries its own offset; always false for a date. */
  offset: boolean
}

const parseBoundary = (name: string, value: string): Boundary => {
  if (ISO_DATE.test(value)) {
    if (!isRealDate(value)) throw new Error(`\`${name}\` ${value} is not a real calendar date.`)
    return { kind: 'date', value, offset: false }
  }
  const m = RFC3339_DATE_TIME.exec(value)
  // The pattern fixes the first ten characters as the date part.
  if (!m || !isRealDate(value.slice(0, 10))) {
    throw new Error(
      `\`${name}\` must be an ISO date for an all-day event (e.g. \`2026-12-24\`) or an RFC 3339 timestamp (e.g. \`2026-12-24T10:00:00+01:00\`); got ${JSON.stringify(value)}.`
    )
  }
  return { kind: 'dateTime', value, offset: m[3] !== undefined }
}

/** The boundary an existing event already has, so an update of one end can be checked against the other. */
const currentBoundary = (b: calendar_v3.Schema$EventDateTime | undefined): Boundary | undefined => {
  if (b?.date) return { kind: 'date', value: b.date, offset: false }
  if (b?.dateTime) return { kind: 'dateTime', value: b.dateTime, offset: true }
  return undefined
}

/**
 * Refuse a window Google would reject or misread: a date mixed with a
 * timestamp, or an end that is not after the start. An all-day end date is
 * exclusive, so a one-day event ends the day after it starts. Timestamps are
 * compared only when both carry an offset or both lack one, so the calendar's
 * timezone cannot change the order.
 */
const checkWindow = (start: Boundary, end: Boundary): void => {
  if (start.kind !== end.kind) {
    throw new Error(
      'Start and end must both be dates (an all-day event) or both be timestamps (a timed event), not one of each.'
    )
  }
  if (start.kind === 'date') {
    if (end.value <= start.value) {
      throw new Error(
        `The end date ${end.value} must be after the start date ${start.value}: an all-day end date is exclusive, so a one-day event on ${start.value} ends the next day.`
      )
    }
    return
  }
  if (start.offset === end.offset && Date.parse(end.value) <= Date.parse(start.value)) {
    throw new Error(`The end ${end.value} must be after the start ${start.value}.`)
  }
}

/**
 * The request shape of one boundary. In a patch the other alternative is
 * cleared, because `events.patch` merges nested objects and a leftover
 * `dateTime` beside a new `date` (or the reverse) would be rejected.
 */
const toEventDateTime = (b: Boundary, clearOther: boolean): calendar_v3.Schema$EventDateTime =>
  b.kind === 'date'
    ? { date: b.value, ...(clearOther ? { dateTime: null } : {}) }
    : { dateTime: b.value, ...(clearOther ? { date: null } : {}) }

/** Refuse a time zone the runtime does not know, before Google is called. */
const checkTimeZone = (timeZone: string | undefined): void => {
  if (timeZone !== undefined && !isTimeZone(timeZone)) {
    throw new Error(
      `\`timeZone\` must be an IANA time zone name such as Europe/London; got ${JSON.stringify(timeZone)}.`
    )
  }
}

const ALL_DAY_TIME_ZONE_REFUSED = '`timeZone` applies only to a timed event; an all-day event has no time zone.'

const REPEATING_NEEDS_TIME_ZONE =
  'A repeating timed event needs `timeZone`, an IANA name such as Europe/London: Google expands the series in it, so the times hold across clock changes.'

/**
 * Build the API's `reminders` from the caller's: the calendar's default unless
 * overrides are given, refusing overrides beside `useDefault: true` and any
 * override outside the API's limits. In a patch, returning to the default sends
 * an empty override list, because a patch replaces arrays whole and a leftover
 * override beside `useDefault: true` would be rejected.
 */
const buildReminders = (reminders: RemindersInput, clearOverrides: boolean): calendar_v3.Schema$Event['reminders'] => {
  const overrides = reminders.overrides
  const useDefault = reminders.useDefault ?? overrides === undefined
  if (useDefault && (overrides?.length ?? 0) > 0) {
    throw new Error('Reminder overrides need `useDefault: false`; omit the overrides to use the calendar’s default.')
  }
  if (useDefault) return { useDefault: true, ...(clearOverrides ? { overrides: [] } : {}) }
  const list = overrides ?? []
  if (list.length > MAX_REMINDER_OVERRIDES) {
    throw new Error(`At most ${MAX_REMINDER_OVERRIDES} reminder overrides are allowed; got ${list.length}.`)
  }
  for (const { method, minutes } of list) {
    if (method !== 'popup' && method !== 'email') {
      throw new Error(`Reminder method must be \`popup\` or \`email\`; got ${JSON.stringify(method)}.`)
    }
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_REMINDER_MINUTES) {
      throw new Error(
        `Reminder minutes must be a whole number from 0 to ${MAX_REMINDER_MINUTES} (four weeks); got ${minutes}.`
      )
    }
  }
  return { useDefault: false, overrides: list.map(({ method, minutes }) => ({ method, minutes })) }
}

/**
 * Check an update against the event it changes: recurrence belongs to a series,
 * never to one occurrence; a time zone only to a timed event; a repeating timed
 * event keeps one; and the series' UNTIL, RDATE and EXDATE stay the same kind
 * as its start when either changes.
 */
const checkRecurringUpdate = (
  eventId: string,
  current: calendar_v3.Schema$Event,
  change: { startAt?: Boundary; endAt?: Boundary; lines?: string[]; timeZone?: string }
): void => {
  const { startAt, endAt, lines, timeZone } = change
  if (lines && current.recurringEventId) {
    throw new Error(
      `Event ${eventId} is one occurrence of the series ${current.recurringEventId}; set \`recurrence\` on the series instead.`
    )
  }
  const currentKind = currentBoundary(current.start)?.kind
  const kind = (startAt ?? endAt)?.kind ?? currentKind
  if (timeZone !== undefined && kind === 'date') throw new Error(ALL_DAY_TIME_ZONE_REFUSED)
  const resulting = lines ?? current.recurrence ?? []
  if (resulting.length === 0 || kind === undefined) return
  if (lines || kind !== currentKind) checkRecurrenceKind(resulting, kind)
  if (kind === 'dateTime' && (timeZone ?? current.start?.timeZone) === undefined) {
    throw new Error(REPEATING_NEEDS_TIME_ZONE)
  }
}

export const createEvent = async (
  cfg: Config,
  {
    calendarId,
    summary,
    start,
    end,
    description,
    location,
    showAs,
    reminders,
    recurrence,
    timeZone,
    attendees
  }: {
    calendarId?: string
    summary: string
    start: string
    end: string
    description?: string
    location?: string
    showAs?: ShowAs
    reminders?: RemindersInput
    recurrence?: string | string[]
    timeZone?: string
    attendees?: unknown
  }
) => {
  if (attendees !== undefined && (!Array.isArray(attendees) || attendees.length > 0))
    return errorResult('creating event', new Error(ATTENDEES_REFUSED))
  try {
    const startAt = parseBoundary('start', start)
    const endAt = parseBoundary('end', end)
    checkWindow(startAt, endAt)
    checkTimeZone(timeZone)
    if (timeZone !== undefined && startAt.kind === 'date') throw new Error(ALL_DAY_TIME_ZONE_REFUSED)
    const lines = recurrence === undefined ? undefined : parseRecurrence(recurrence)
    if (lines) {
      checkRecurrenceKind(lines, startAt.kind)
      if (startAt.kind === 'dateTime' && timeZone === undefined) throw new Error(REPEATING_NEEDS_TIME_ZONE)
    }
    const zone = timeZone === undefined ? {} : { timeZone }
    const requestBody: calendar_v3.Schema$Event = {
      summary,
      start: { ...toEventDateTime(startAt, false), ...zone },
      end: { ...toEventDateTime(endAt, false), ...zone },
      description,
      location
    }
    if (lines) requestBody.recurrence = lines
    if (showAs !== undefined) requestBody.transparency = TRANSPARENCY[showAs]
    if (reminders !== undefined) requestBody.reminders = buildReminders(reminders, false)
    const calendar = calendarService(cfg.auth)
    const res = await calendar.events.insert({
      calendarId: calendarId ?? 'primary',
      ...NO_UPDATES,
      requestBody
    })
    return jsonResult(trimEvent(res.data))
  } catch (err) {
    return errorResult('creating event', err)
  }
}

export const updateEvent = async (
  cfg: Config,
  {
    calendarId,
    eventId,
    summary,
    start,
    end,
    description,
    location,
    showAs,
    reminders,
    recurrence,
    timeZone,
    attendees
  }: {
    calendarId?: string
    eventId: string
    summary?: string
    start?: string
    end?: string
    description?: string
    location?: string
    showAs?: ShowAs
    reminders?: RemindersInput
    recurrence?: string | string[]
    timeZone?: string
    attendees?: unknown
  }
) => {
  if (attendees !== undefined) return errorResult('updating event', new Error(ATTENDEES_REFUSED))
  try {
    // Validate what the caller sent before any API call.
    const startAt = start === undefined ? undefined : parseBoundary('start', start)
    const endAt = end === undefined ? undefined : parseBoundary('end', end)
    if (startAt && endAt) checkWindow(startAt, endAt)
    const remindersBody = reminders === undefined ? undefined : buildReminders(reminders, true)
    checkTimeZone(timeZone)
    const lines = recurrence === undefined ? undefined : parseRecurrence(recurrence)
    const calendar = calendarService(cfg.auth)
    const resolvedCalendarId = calendarId ?? 'primary'
    const current = await calendar.events.get({ calendarId: resolvedCalendarId, eventId })
    if (isMeeting(current.data)) throw meetingRefused(eventId, current.data, 'changing')
    // Moving one end is checked against the event's other, unchanged end.
    if (startAt && !endAt) {
      const other = currentBoundary(current.data.end)
      if (other) checkWindow(startAt, other)
    }
    if (endAt && !startAt) {
      const other = currentBoundary(current.data.start)
      if (other) checkWindow(other, endAt)
    }
    checkRecurringUpdate(eventId, current.data, { startAt, endAt, lines, timeZone })
    // events.patch merges: only the fields present in the request body change.
    const requestBody: calendar_v3.Schema$Event = {}
    if (summary !== undefined) requestBody.summary = summary
    const zone = timeZone === undefined ? {} : { timeZone }
    if (startAt || timeZone !== undefined) {
      requestBody.start = { ...(startAt ? toEventDateTime(startAt, true) : {}), ...zone }
    }
    if (endAt || timeZone !== undefined) requestBody.end = { ...(endAt ? toEventDateTime(endAt, true) : {}), ...zone }
    if (lines) requestBody.recurrence = lines
    if (description !== undefined) requestBody.description = description
    if (location !== undefined) requestBody.location = location
    if (showAs !== undefined) requestBody.transparency = TRANSPARENCY[showAs]
    if (remindersBody) requestBody.reminders = remindersBody
    const res = await calendar.events.patch({ calendarId: resolvedCalendarId, eventId, ...NO_UPDATES, requestBody })
    return jsonResult(trimEvent(res.data))
  } catch (err) {
    return errorResult('updating event', err)
  }
}

/** Google's largest page of instances, and how many pages a series check reads. */
const INSTANCE_PAGE_SIZE = 2500
export const MAX_INSTANCE_PAGES = 10

/**
 * Before a whole series goes, read every live occurrence: one changed on its
 * own may carry guests the series does not, and deleting the series would
 * cancel it on their calendars too. Refuse rather than guess past the last
 * page read.
 */
const checkSeriesOccurrences = async (
  calendar: calendar_v3.Calendar,
  calendarId: string,
  seriesId: string
): Promise<void> => {
  let pageToken: string | undefined
  for (let page = 0; page < MAX_INSTANCE_PAGES; page++) {
    const res = await calendar.events.instances({
      calendarId,
      eventId: seriesId,
      maxResults: INSTANCE_PAGE_SIZE,
      pageToken
    })
    const meeting = (res.data.items ?? []).find(isMeeting)
    if (meeting) {
      throw new Error(
        `Refused: occurrence ${meeting.id ?? ''} ("${meeting.summary ?? ''}") of the series ${seriesId} is a meeting, and deleting the series would notify its attendees or organiser. Delete the other occurrences one by one, or change it in Google Calendar instead.`
      )
    }
    pageToken = res.data.nextPageToken ?? undefined
    if (!pageToken) return
  }
  throw new Error(
    `Refused: the series ${seriesId} has more than ${MAX_INSTANCE_PAGES * INSTANCE_PAGE_SIZE} occurrences to check for meetings; delete it in Google Calendar instead.`
  )
}

/** What a delete removes: a one-off event, a whole series, or one occurrence of a series. */
export type DeleteScope = 'single' | 'series' | 'occurrence'

export const deleteEvent = async (
  cfg: Config,
  { calendarId, eventId, dry_run }: { calendarId?: string; eventId: string; dry_run: boolean }
) => {
  try {
    const calendar = calendarService(cfg.auth)
    const resolvedCalendarId = calendarId ?? 'primary'
    // Look up the event first, in a preview and a live call alike: the caller
    // sees what would be deleted, and a meeting is refused before any delete.
    const res = await calendar.events.get({ calendarId: resolvedCalendarId, eventId })
    if (isMeeting(res.data)) throw meetingRefused(eventId, res.data, 'deleting')
    const seriesId = res.data.recurringEventId ?? undefined
    let scope: DeleteScope = 'single'
    if (seriesId) {
      // One occurrence: its series must be personal too, since the
      // occurrence's cancellation is a change to the series.
      const series = await calendar.events.get({ calendarId: resolvedCalendarId, eventId: seriesId })
      if (isMeeting(series.data)) throw meetingRefused(seriesId, series.data, 'deleting an occurrence of')
      scope = 'occurrence'
    } else if (res.data.recurrence?.length) {
      await checkSeriesOccurrences(calendar, resolvedCalendarId, eventId)
      scope = 'series'
    }
    const series = seriesId ? { recurringEventId: seriesId } : {}
    if (dry_run) {
      return jsonResult({ eventId, scope, ...series, dry_run: true, deleted: false, would_delete: trimEvent(res.data) })
    }
    await calendar.events.delete({ calendarId: resolvedCalendarId, eventId, ...NO_UPDATES })
    return jsonResult({ eventId, scope, ...series, dry_run: false, deleted: true })
  } catch (err) {
    return errorResult('deleting event', err)
  }
}
