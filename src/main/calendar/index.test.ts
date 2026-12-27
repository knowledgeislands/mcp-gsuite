import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '../../config/index.js'

vi.mock('../google-client/index.js', () => ({
  calendarService: vi.fn()
}))

import type { RemindersInput } from './index.js'

const client = await import('../google-client/index.js')
const {
  ATTENDEES_REFUSED,
  createEvent,
  deleteEvent,
  getEvent,
  listCalendars,
  listEvents,
  MAX_INSTANCE_PAGES,
  updateEvent
} = await import('./index.js')

const calendarServiceMock = client.calendarService as ReturnType<typeof vi.fn>

// Config is injected; only the slices these handlers read need to be present.
const cfg = { auth: {} } as unknown as Config

const makeCalendar = () => ({
  calendarList: {
    list: vi.fn()
  },
  events: {
    list: vi.fn(),
    get: vi.fn(),
    insert: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    instances: vi.fn()
  }
})

beforeEach(() => {
  calendarServiceMock.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('listCalendars', () => {
  it('returns {id, summary} rows, marking the primary calendar', async () => {
    const calendar = makeCalendar()
    calendar.calendarList.list.mockResolvedValue({
      data: {
        items: [
          { id: 'kris@kris.me.uk', summary: 'Kris', primary: true },
          { id: 'team@group.calendar.google.com', summary: 'Team' }
        ]
      }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await listCalendars(cfg)
    expect(JSON.parse(r.content[0].text)).toEqual({
      calendars: [
        { id: 'kris@kris.me.uk', summary: 'Kris', primary: true },
        { id: 'team@group.calendar.google.com', summary: 'Team' }
      ]
    })
    expect(calendar.calendarList.list).toHaveBeenCalledWith()
  })

  it('handles a missing items array and defaults missing id/summary', async () => {
    const calendar = makeCalendar()
    calendar.calendarList.list.mockResolvedValueOnce({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    const empty = await listCalendars(cfg)
    expect(JSON.parse(empty.content[0].text)).toEqual({ calendars: [] })

    calendar.calendarList.list.mockResolvedValueOnce({ data: { items: [{}] } })
    const sparse = await listCalendars(cfg)
    expect(JSON.parse(sparse.content[0].text)).toEqual({ calendars: [{ id: '', summary: '' }] })
  })

  it('returns an error result when the Calendar API throws', async () => {
    const calendar = makeCalendar()
    calendar.calendarList.list.mockRejectedValue({
      response: { status: 401, data: { error: { message: 'Invalid Credentials' } } }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await listCalendars(cfg)
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toBe(
      "Error listing calendars: HTTP 401: Invalid Credentials — Re-authenticate with the `gsuite_auth_start` tool. It is a write-level tool: if your client does not list it, set MCP_GSUITE_ACCESS_LEVEL=write in the client's configuration for this server, restart the client, run the tool, then set the level back to read if you prefer; the token stays valid."
    )
  })

  it('returns an error result when calendarService itself throws (no token)', async () => {
    calendarServiceMock.mockImplementation(() => {
      throw new Error('No tokens found at /tmp/x')
    })

    const r = await listCalendars(cfg)
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toMatch(/No tokens found/)
  })
})

describe('listEvents', () => {
  it('lists trimmed events on the primary calendar by default (singleEvents, ordered by start)', async () => {
    const calendar = makeCalendar()
    calendar.events.list.mockResolvedValue({
      data: {
        items: [
          {
            id: 'e1',
            summary: 'Standup',
            start: { dateTime: '2026-07-08T09:00:00Z' },
            end: { dateTime: '2026-07-08T09:15:00Z' },
            status: 'confirmed',
            location: 'Meet'
          },
          // All-day event shown as free: start/end carry `date`, no location.
          {
            id: 'e2',
            summary: 'Holiday',
            start: { date: '2026-07-09' },
            end: { date: '2026-07-10' },
            status: 'confirmed',
            transparency: 'transparent'
          }
        ]
      }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await listEvents(cfg, {})
    expect(JSON.parse(r.content[0].text)).toEqual({
      events: [
        {
          eventId: 'e1',
          summary: 'Standup',
          start: '2026-07-08T09:00:00Z',
          end: '2026-07-08T09:15:00Z',
          allDay: false,
          status: 'confirmed',
          showAs: 'busy',
          location: 'Meet'
        },
        {
          eventId: 'e2',
          summary: 'Holiday',
          start: '2026-07-09',
          end: '2026-07-10',
          allDay: true,
          status: 'confirmed',
          showAs: 'free'
        }
      ]
    })
    expect(calendar.events.list).toHaveBeenCalledWith({
      calendarId: 'primary',
      timeMin: undefined,
      timeMax: undefined,
      q: undefined,
      maxResults: undefined,
      singleEvents: true,
      orderBy: 'startTime'
    })
  })

  it('passes window, query, maxResults, and an explicit calendarId through', async () => {
    const calendar = makeCalendar()
    calendar.events.list.mockResolvedValue({ data: { items: [] } })
    calendarServiceMock.mockReturnValue(calendar)

    await listEvents(cfg, {
      calendarId: 'team@group.calendar.google.com',
      timeMin: '2026-07-01T00:00:00Z',
      timeMax: '2026-08-01T00:00:00Z',
      query: 'review',
      maxResults: 10
    })
    expect(calendar.events.list).toHaveBeenCalledWith({
      calendarId: 'team@group.calendar.google.com',
      timeMin: '2026-07-01T00:00:00Z',
      timeMax: '2026-08-01T00:00:00Z',
      q: 'review',
      maxResults: 10,
      singleEvents: true,
      orderBy: 'startTime'
    })
  })

  it('handles a missing items array and defaults sparse event fields', async () => {
    const calendar = makeCalendar()
    calendar.events.list.mockResolvedValueOnce({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    const empty = await listEvents(cfg, {})
    expect(JSON.parse(empty.content[0].text)).toEqual({ events: [] })

    calendar.events.list.mockResolvedValueOnce({ data: { items: [{}] } })
    const sparse = await listEvents(cfg, {})
    expect(JSON.parse(sparse.content[0].text)).toEqual({
      events: [{ eventId: '', summary: '', start: '', end: '', allDay: false, status: '', showAs: 'busy' }]
    })
  })

  it('returns an error result when the Calendar API throws', async () => {
    const calendar = makeCalendar()
    calendar.events.list.mockRejectedValue({
      response: { status: 404, data: { error: { message: 'Not Found' } } }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await listEvents(cfg, { calendarId: 'nope' })
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toBe('Error listing events: HTTP 404: Not Found')
  })
})

describe('getEvent', () => {
  it('returns the trimmed event plus description and attendee emails', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue({
      data: {
        id: 'e1',
        summary: 'Planning',
        start: { dateTime: '2026-07-08T10:00:00Z' },
        end: { dateTime: '2026-07-08T11:00:00Z' },
        status: 'confirmed',
        location: 'Room 4',
        description: 'Quarterly planning.',
        attendees: [{ email: 'a@example.com' }, {}]
      }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await getEvent(cfg, { eventId: 'e1' })
    expect(JSON.parse(r.content[0].text)).toEqual({
      eventId: 'e1',
      summary: 'Planning',
      start: '2026-07-08T10:00:00Z',
      end: '2026-07-08T11:00:00Z',
      allDay: false,
      status: 'confirmed',
      location: 'Room 4',
      description: 'Quarterly planning.',
      attendees: ['a@example.com', ''],
      showAs: 'busy',
      reminders: { useDefault: true, overrides: [] }
    })
    expect(calendar.events.get).toHaveBeenCalledWith({ calendarId: 'primary', eventId: 'e1' })
  })

  it('uses an explicit calendarId and defaults description/attendees when absent', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue({ data: { id: 'e1' } })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await getEvent(cfg, { calendarId: 'other@example.com', eventId: 'e1' })
    expect(JSON.parse(r.content[0].text)).toEqual({
      eventId: 'e1',
      summary: '',
      start: '',
      end: '',
      allDay: false,
      status: '',
      description: '',
      attendees: [],
      showAs: 'busy',
      reminders: { useDefault: true, overrides: [] }
    })
    expect(calendar.events.get).toHaveBeenCalledWith({ calendarId: 'other@example.com', eventId: 'e1' })
  })

  it('reports a free event and its own reminders, defaulting sparse overrides', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue({
      data: {
        id: 'e1',
        transparency: 'transparent',
        reminders: { useDefault: false, overrides: [{ method: 'email', minutes: 1440 }, {}] }
      }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await getEvent(cfg, { eventId: 'e1' })
    const body = JSON.parse(r.content[0].text)
    expect(body.showAs).toBe('free')
    expect(body.reminders).toEqual({
      useDefault: false,
      overrides: [
        { method: 'email', minutes: 1440 },
        { method: '', minutes: 0 }
      ]
    })
  })

  it('returns an error result on 404', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockRejectedValue({
      response: { status: 404, data: { error: { message: 'Not Found' } } }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await getEvent(cfg, { eventId: 'nope' })
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toBe('Error getting event: HTTP 404: Not Found')
  })
})

// A personal event: this calendar organised it and it has no guests.
const personal = (extra: Record<string, unknown> = {}) => ({
  data: {
    id: 'e1',
    summary: 'Doomed',
    start: { dateTime: '2026-07-09T10:00:00Z' },
    end: { dateTime: '2026-07-09T11:00:00Z' },
    status: 'confirmed',
    organizer: { email: 'me@example.com', self: true },
    ...extra
  }
})

// Every shape that makes an event a meeting, so any write to it could notify someone.
const MEETINGS: [string, Record<string, unknown>][] = [
  ['an organised meeting with guests', { attendees: [{ email: 'a@example.com' }] }],
  ['an invitation someone else organised', { organizer: { email: 'boss@example.com' } }],
  ['an event with no organiser flag', { organizer: undefined }]
]

describe('createEvent', () => {
  it('creates a personal event with sendUpdates none and returns the trimmed projection', async () => {
    const calendar = makeCalendar()
    calendar.events.insert.mockResolvedValue({
      data: {
        id: 'new1',
        summary: 'Sync',
        start: { dateTime: '2026-07-09T10:00:00Z' },
        end: { dateTime: '2026-07-09T10:30:00Z' },
        status: 'confirmed'
      }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await createEvent(cfg, {
      summary: 'Sync',
      start: '2026-07-09T10:00:00Z',
      end: '2026-07-09T10:30:00Z',
      description: 'Weekly sync',
      location: 'Meet',
      attendees: []
    })
    expect(JSON.parse(r.content[0].text)).toEqual({
      eventId: 'new1',
      summary: 'Sync',
      start: '2026-07-09T10:00:00Z',
      end: '2026-07-09T10:30:00Z',
      allDay: false,
      status: 'confirmed',
      showAs: 'busy'
    })
    expect(calendar.events.insert).toHaveBeenCalledWith({
      calendarId: 'primary',
      sendUpdates: 'none',
      requestBody: {
        summary: 'Sync',
        start: { dateTime: '2026-07-09T10:00:00Z' },
        end: { dateTime: '2026-07-09T10:30:00Z' },
        description: 'Weekly sync',
        location: 'Meet'
      }
    })
  })

  it('honours an explicit calendarId and never sends updates', async () => {
    const calendar = makeCalendar()
    calendar.events.insert.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    await createEvent(cfg, {
      calendarId: 'other@example.com',
      summary: 'Solo',
      start: '2026-07-09T10:00:00',
      end: '2026-07-09T11:00:00'
    })
    expect(calendar.events.insert).toHaveBeenCalledWith({
      calendarId: 'other@example.com',
      sendUpdates: 'none',
      requestBody: {
        summary: 'Solo',
        start: { dateTime: '2026-07-09T10:00:00' },
        end: { dateTime: '2026-07-09T11:00:00' },
        description: undefined,
        location: undefined
      }
    })
  })

  it.each([[['a@example.com']], ['a@example.com'], [[{ email: 'a@example.com' }]]])(
    'never notifies attendees: refuses attendees %j without calling the API',
    async (attendees) => {
      const calendar = makeCalendar()
      calendarServiceMock.mockReturnValue(calendar)

      const r = await createEvent(cfg, { summary: 'Sync', start: 'x', end: 'y', attendees })
      expect(r).toHaveProperty('isError', true)
      expect(r.content[0].text).toBe(`Error creating event: ${ATTENDEES_REFUSED}`)
      expect(calendar.events.insert).not.toHaveBeenCalled()
    }
  )

  it('creates an all-day event from ISO dates, with an exclusive end date', async () => {
    const calendar = makeCalendar()
    calendar.events.insert.mockResolvedValue({
      data: { id: 'ad1', summary: 'Holiday', start: { date: '2026-12-24' }, end: { date: '2026-12-27' } }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await createEvent(cfg, { summary: 'Holiday', start: '2026-12-24', end: '2026-12-27' })
    expect(JSON.parse(r.content[0].text)).toMatchObject({ eventId: 'ad1', start: '2026-12-24', end: '2026-12-27' })
    expect(calendar.events.insert).toHaveBeenCalledWith({
      calendarId: 'primary',
      sendUpdates: 'none',
      requestBody: {
        summary: 'Holiday',
        start: { date: '2026-12-24' },
        end: { date: '2026-12-27' },
        description: undefined,
        location: undefined
      }
    })
  })

  it.each([
    ['free', 'transparent'],
    ['busy', 'opaque']
  ] as const)('maps showAs %s to transparency %s', async (showAs, transparency) => {
    const calendar = makeCalendar()
    calendar.events.insert.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    await createEvent(cfg, { summary: 'Focus', start: '2026-12-24', end: '2026-12-25', showAs })
    expect(calendar.events.insert.mock.calls[0][0].requestBody.transparency).toBe(transparency)
  })

  it.each([
    ['no reminders field given', undefined, undefined],
    ['an empty reminders object', {}, { useDefault: true }],
    ['useDefault true', { useDefault: true }, { useDefault: true }],
    ['useDefault true with an empty list', { useDefault: true, overrides: [] }, { useDefault: true }],
    ['useDefault false and no overrides (no reminders)', { useDefault: false }, { useDefault: false, overrides: [] }],
    [
      'overrides alone',
      {
        overrides: [
          { method: 'popup', minutes: 0 },
          { method: 'email', minutes: 40320 }
        ]
      },
      {
        useDefault: false,
        overrides: [
          { method: 'popup', minutes: 0 },
          { method: 'email', minutes: 40320 }
        ]
      }
    ]
  ] as const)('builds reminders from %s', async (_label, reminders, expected) => {
    const calendar = makeCalendar()
    calendar.events.insert.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    await createEvent(cfg, {
      summary: 'Dentist',
      start: '2026-12-24T10:00:00Z',
      end: '2026-12-24T11:00:00Z',
      reminders: reminders as RemindersInput | undefined
    })
    const body = calendar.events.insert.mock.calls[0][0].requestBody
    if (expected === undefined) expect(body).not.toHaveProperty('reminders')
    else expect(body.reminders).toEqual(expected)
  })

  it.each([
    [
      'overrides beside useDefault true',
      { useDefault: true, overrides: [{ method: 'popup', minutes: 10 }] },
      /need `useDefault: false`/
    ],
    [
      'six overrides',
      { overrides: Array.from({ length: 6 }, (_, i) => ({ method: 'popup', minutes: i })) },
      /At most 5 reminder overrides/
    ],
    ['an unknown method', { overrides: [{ method: 'sms', minutes: 10 }] }, /must be `popup` or `email`; got "sms"/],
    ['negative minutes', { overrides: [{ method: 'popup', minutes: -1 }] }, /from 0 to 40320 \(four weeks\); got -1/],
    ['minutes over four weeks', { overrides: [{ method: 'email', minutes: 40321 }] }, /got 40321/],
    ['fractional minutes', { overrides: [{ method: 'email', minutes: 1.5 }] }, /got 1.5/]
  ])('refuses %s without calling the API', async (_label, reminders, message) => {
    const calendar = makeCalendar()
    calendarServiceMock.mockReturnValue(calendar)

    const r = await createEvent(cfg, {
      summary: 'Dentist',
      start: '2026-12-24',
      end: '2026-12-25',
      reminders: reminders as RemindersInput
    })
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toMatch(message)
    expect(calendar.events.insert).not.toHaveBeenCalled()
  })

  it.each([
    ['a date mixed with a timestamp', '2026-12-24', '2026-12-24T11:00:00Z', /both be dates .* or both be timestamps/],
    ['an all-day end on the start day', '2026-12-24', '2026-12-24', /end date 2026-12-24 must be after the start date/],
    ['an all-day end before the start', '2026-12-24', '2026-12-23', /exclusive/],
    ['a timed end before the start', '2026-12-24T11:00:00Z', '2026-12-24T10:00:00Z', /end .* must be after the start/],
    [
      'a timed end equal to the start across offsets',
      '2026-12-24T11:00:00+01:00',
      '2026-12-24T10:00:00Z',
      /must be after the start/
    ],
    ['an impossible date', '2026-02-30', '2026-03-01', /`start` 2026-02-30 is not a real calendar date/],
    ['a timestamp on an impossible date', '2026-12-24T10:00:00Z', '2026-13-01T10:00:00Z', /`end` must be an ISO date/],
    ['a timestamp without seconds', '2026-12-24T10:00Z', '2026-12-24T11:00:00Z', /`start` must be an ISO date/],
    ['free text', 'tomorrow', '2026-12-24T11:00:00Z', /got "tomorrow"/]
  ])('refuses %s without calling the API', async (_label, start, end, message) => {
    const calendar = makeCalendar()
    calendarServiceMock.mockReturnValue(calendar)

    const r = await createEvent(cfg, { summary: 'Bad', start, end })
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toMatch(message)
    expect(calendar.events.insert).not.toHaveBeenCalled()
  })

  it('leaves the order to Google when only one timestamp carries an offset', async () => {
    const calendar = makeCalendar()
    calendar.events.insert.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await createEvent(cfg, { summary: 'Late', start: '2026-12-24T11:00:00', end: '2026-12-24T10:30:00Z' })
    expect(r).not.toHaveProperty('isError')
    expect(calendar.events.insert).toHaveBeenCalled()
  })

  it('returns an error result when the Calendar API rejects the event', async () => {
    const calendar = makeCalendar()
    calendar.events.insert.mockRejectedValue({
      response: { status: 400, data: { error: { message: 'The specified time range is invalid.' } } }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await createEvent(cfg, { summary: 'Bad', start: '2026-07-09T10:00:00Z', end: '2026-07-09T11:00:00Z' })
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toBe('Error creating event: HTTP 400: The specified time range is invalid.')
  })
})

describe('updateEvent', () => {
  it('patches only the provided fields with sendUpdates none and returns the trimmed projection', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal())
    calendar.events.patch.mockResolvedValue({
      data: {
        id: 'e1',
        summary: 'Renamed',
        start: { dateTime: '2026-07-09T10:00:00Z' },
        end: { dateTime: '2026-07-09T11:00:00Z' },
        status: 'confirmed'
      }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'e1', summary: 'Renamed' })
    expect(JSON.parse(r.content[0].text)).toEqual({
      eventId: 'e1',
      summary: 'Renamed',
      start: '2026-07-09T10:00:00Z',
      end: '2026-07-09T11:00:00Z',
      allDay: false,
      status: 'confirmed',
      showAs: 'busy'
    })
    expect(calendar.events.get).toHaveBeenCalledWith({ calendarId: 'primary', eventId: 'e1' })
    expect(calendar.events.patch).toHaveBeenCalledWith({
      calendarId: 'primary',
      eventId: 'e1',
      sendUpdates: 'none',
      requestBody: { summary: 'Renamed' }
    })
  })

  it('maps every mutable field into the patch body (explicit calendarId)', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal())
    calendar.events.patch.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    await updateEvent(cfg, {
      calendarId: 'other@example.com',
      eventId: 'e1',
      summary: 'S',
      start: '2026-07-09T10:00:00Z',
      end: '2026-07-09T11:00:00Z',
      description: 'D',
      location: 'L'
    })
    expect(calendar.events.patch).toHaveBeenCalledWith({
      calendarId: 'other@example.com',
      eventId: 'e1',
      sendUpdates: 'none',
      requestBody: {
        summary: 'S',
        start: { dateTime: '2026-07-09T10:00:00Z', date: null },
        end: { dateTime: '2026-07-09T11:00:00Z', date: null },
        description: 'D',
        location: 'L'
      }
    })
  })

  it('sends an empty patch body when no mutable fields are provided', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal())
    calendar.events.patch.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    await updateEvent(cfg, { eventId: 'e1' })
    expect(calendar.events.patch).toHaveBeenCalledWith({
      calendarId: 'primary',
      eventId: 'e1',
      sendUpdates: 'none',
      requestBody: {}
    })
  })

  it.each([[['a@example.com']], [[]]])(
    'never notifies attendees: refuses an attendees list %j without calling the API',
    async (attendees) => {
      const calendar = makeCalendar()
      calendarServiceMock.mockReturnValue(calendar)

      const r = await updateEvent(cfg, { eventId: 'e1', attendees })
      expect(r).toHaveProperty('isError', true)
      expect(r.content[0].text).toBe(`Error updating event: ${ATTENDEES_REFUSED}`)
      expect(calendar.events.get).not.toHaveBeenCalled()
      expect(calendar.events.patch).not.toHaveBeenCalled()
    }
  )

  it.each(MEETINGS)('never notifies attendees: refuses to change %s', async (_label, shape) => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal(shape))
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'e1', summary: 'Moved' })
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toMatch(/^Error updating event: Refused: event e1 \("Doomed"\) is a meeting/)
    expect(calendar.events.patch).not.toHaveBeenCalled()
  })

  it('turns a timed event into an all-day one, clearing the timestamps', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal())
    calendar.events.patch.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'e1', start: '2026-07-09', end: '2026-07-10' })
    expect(r).not.toHaveProperty('isError')
    expect(calendar.events.patch.mock.calls[0][0].requestBody).toEqual({
      start: { date: '2026-07-09', dateTime: null },
      end: { date: '2026-07-10', dateTime: null }
    })
  })

  it('moves one end of an all-day event, checked against the other end', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal({ start: { date: '2026-07-09' }, end: { date: '2026-07-10' } }))
    calendar.events.patch.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    await updateEvent(cfg, { eventId: 'e1', end: '2026-07-12' })
    expect(calendar.events.patch.mock.calls[0][0].requestBody).toEqual({ end: { date: '2026-07-12', dateTime: null } })

    await updateEvent(cfg, { eventId: 'e1', start: '2026-07-08' })
    expect(calendar.events.patch.mock.calls[1][0].requestBody).toEqual({
      start: { date: '2026-07-08', dateTime: null }
    })
  })

  it.each([
    ['a date start against a timed end', { start: '2026-07-09' }, personal(), /both be dates/],
    [
      'a timestamp end against an all-day start',
      { end: '2026-07-09T12:00:00Z' },
      personal({ start: { date: '2026-07-09' }, end: { date: '2026-07-10' } }),
      /both be dates/
    ],
    ['a start after the current end', { start: '2026-07-09T12:00:00Z' }, personal(), /must be after the start/],
    ['an end before the current start', { end: '2026-07-09T09:00:00Z' }, personal(), /must be after the start/]
  ])('refuses %s without patching', async (_label, change, current, message) => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(current)
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'e1', ...change })
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toMatch(message)
    expect(calendar.events.patch).not.toHaveBeenCalled()
  })

  it('skips the cross-check when the current event lacks the other boundary', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal({ start: undefined, end: undefined }))
    calendar.events.patch.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    await updateEvent(cfg, { eventId: 'e1', start: '2026-07-09' })
    await updateEvent(cfg, { eventId: 'e1', end: '2026-07-10' })
    expect(calendar.events.patch).toHaveBeenCalledTimes(2)
  })

  it('refuses a mixed pair before reading the event', async () => {
    const calendar = makeCalendar()
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'e1', start: '2026-07-09', end: '2026-07-09T12:00:00Z' })
    expect(r).toHaveProperty('isError', true)
    expect(calendar.events.get).not.toHaveBeenCalled()
  })

  it('sets free or busy and reminders, clearing old overrides on a return to the default', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal())
    calendar.events.patch.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    await updateEvent(cfg, {
      eventId: 'e1',
      showAs: 'free',
      reminders: { overrides: [{ method: 'popup', minutes: 30 }] }
    })
    expect(calendar.events.patch.mock.calls[0][0].requestBody).toEqual({
      transparency: 'transparent',
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] }
    })

    await updateEvent(cfg, { eventId: 'e1', showAs: 'busy', reminders: { useDefault: true } })
    expect(calendar.events.patch.mock.calls[1][0].requestBody).toEqual({
      transparency: 'opaque',
      reminders: { useDefault: true, overrides: [] }
    })
  })

  it('refuses invalid reminders before reading the event', async () => {
    const calendar = makeCalendar()
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'e1', reminders: { overrides: [{ method: 'popup', minutes: 50000 }] } })
    expect(r).toHaveProperty('isError', true)
    expect(calendar.events.get).not.toHaveBeenCalled()
  })

  it('returns an error result on 404', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockRejectedValue({
      response: { status: 404, data: { error: { message: 'Not Found' } } }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'nope', summary: 'X' })
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toBe('Error updating event: HTTP 404: Not Found')
    expect(calendar.events.patch).not.toHaveBeenCalled()
  })
})

describe('deleteEvent', () => {
  it('deletes a personal event with sendUpdates none when dry_run is false', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal())
    calendar.events.delete.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await deleteEvent(cfg, { eventId: 'e1', dry_run: false })
    expect(JSON.parse(r.content[0].text)).toEqual({ eventId: 'e1', scope: 'single', dry_run: false, deleted: true })
    expect(calendar.events.delete).toHaveBeenCalledWith({ calendarId: 'primary', eventId: 'e1', sendUpdates: 'none' })
  })

  it('returns a preview without calling delete when dry_run is true (explicit calendarId)', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal())
    calendarServiceMock.mockReturnValue(calendar)

    const r = await deleteEvent(cfg, { calendarId: 'other@example.com', eventId: 'e1', dry_run: true })
    expect(JSON.parse(r.content[0].text)).toEqual({
      eventId: 'e1',
      scope: 'single',
      dry_run: true,
      deleted: false,
      would_delete: {
        eventId: 'e1',
        summary: 'Doomed',
        start: '2026-07-09T10:00:00Z',
        end: '2026-07-09T11:00:00Z',
        allDay: false,
        status: 'confirmed',
        showAs: 'busy'
      }
    })
    expect(calendar.events.get).toHaveBeenCalledWith({ calendarId: 'other@example.com', eventId: 'e1' })
    expect(calendar.events.delete).not.toHaveBeenCalled()
  })

  it.each(MEETINGS)('never notifies attendees: refuses to delete %s, live or preview', async (_label, shape) => {
    for (const dry_run of [false, true]) {
      const calendar = makeCalendar()
      calendar.events.get.mockResolvedValue(personal(shape))
      calendarServiceMock.mockReturnValue(calendar)

      const r = await deleteEvent(cfg, { eventId: 'e1', dry_run })
      expect(r).toHaveProperty('isError', true)
      expect(r.content[0].text).toMatch(/^Error deleting event: Refused: event e1 \("Doomed"\) is a meeting/)
      expect(calendar.events.delete).not.toHaveBeenCalled()
    }
  })

  it('a refusal uses a placeholder for a missing summary', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue({ data: { id: 'e1' } })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await deleteEvent(cfg, { eventId: 'e1', dry_run: true })
    expect(r.content[0].text).toMatch(/Refused: event e1 \(""\) is a meeting/)
  })

  it('returns an error result on 410 (already deleted)', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal())
    calendar.events.delete.mockRejectedValue({
      response: { status: 410, data: { error: { message: 'Resource has been deleted' } } }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await deleteEvent(cfg, { eventId: 'gone', dry_run: false })
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toBe('Error deleting event: HTTP 410: Resource has been deleted')
  })
})

// ── recurrence and time zones ──

const LONDON = 'Europe/London'
const timedSeries = (extra: Record<string, unknown> = {}) =>
  personal({
    start: { dateTime: '2027-01-01T10:00:00Z', timeZone: LONDON },
    end: { dateTime: '2027-01-01T11:00:00Z', timeZone: LONDON },
    recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=1'],
    ...extra
  })

describe('recurrence in read output', () => {
  it('lists an occurrence with its series id and time zone', async () => {
    const calendar = makeCalendar()
    calendar.events.list.mockResolvedValue({
      data: {
        items: [
          {
            id: 'e1_20270101T100000Z',
            summary: 'Rent',
            start: { dateTime: '2027-01-01T10:00:00Z', timeZone: LONDON },
            end: { dateTime: '2027-01-01T11:00:00Z', timeZone: LONDON },
            status: 'confirmed',
            recurringEventId: 'e1'
          }
        ]
      }
    })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await listEvents(cfg, {})
    expect(JSON.parse(r.content[0].text).events[0]).toEqual({
      eventId: 'e1_20270101T100000Z',
      summary: 'Rent',
      start: '2027-01-01T10:00:00Z',
      end: '2027-01-01T11:00:00Z',
      allDay: false,
      status: 'confirmed',
      showAs: 'busy',
      recurringEventId: 'e1',
      timeZone: LONDON
    })
  })

  it('gets a series with its recurrence lines', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(timedSeries())
    calendarServiceMock.mockReturnValue(calendar)

    const r = await getEvent(cfg, { eventId: 'e1' })
    const event = JSON.parse(r.content[0].text)
    expect(event.recurrence).toEqual(['RRULE:FREQ=MONTHLY;BYMONTHDAY=1'])
    expect(event.timeZone).toBe(LONDON)
  })
})

describe('createEvent recurrence', () => {
  it('creates a monthly timed series in a time zone', async () => {
    const calendar = makeCalendar()
    calendar.events.insert.mockResolvedValue(timedSeries())
    calendarServiceMock.mockReturnValue(calendar)

    const r = await createEvent(cfg, {
      summary: 'Rent',
      start: '2027-01-01T10:00:00',
      end: '2027-01-01T11:00:00',
      recurrence: 'FREQ=MONTHLY;BYMONTHDAY=1',
      timeZone: LONDON
    })
    expect(r).not.toHaveProperty('isError')
    expect(JSON.parse(r.content[0].text).recurrence).toEqual(['RRULE:FREQ=MONTHLY;BYMONTHDAY=1'])
    expect(calendar.events.insert).toHaveBeenCalledWith({
      calendarId: 'primary',
      sendUpdates: 'none',
      requestBody: {
        summary: 'Rent',
        start: { dateTime: '2027-01-01T10:00:00', timeZone: LONDON },
        end: { dateTime: '2027-01-01T11:00:00', timeZone: LONDON },
        description: undefined,
        location: undefined,
        recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=1']
      }
    })
  })

  it('creates a yearly all-day series without a time zone', async () => {
    const calendar = makeCalendar()
    calendar.events.insert.mockResolvedValue({ data: { id: 'b1' } })
    calendarServiceMock.mockReturnValue(calendar)

    await createEvent(cfg, {
      summary: 'Birthday',
      start: '2027-03-14',
      end: '2027-03-15',
      recurrence: ['RRULE:FREQ=YEARLY', 'EXDATE;VALUE=DATE:20280314']
    })
    expect(calendar.events.insert.mock.calls[0][0].requestBody).toMatchObject({
      start: { date: '2027-03-14' },
      end: { date: '2027-03-15' },
      recurrence: ['RRULE:FREQ=YEARLY', 'EXDATE;VALUE=DATE:20280314']
    })
  })

  it.each([
    [
      'a repeating timed event without a time zone',
      { start: '2027-01-01T10:00:00Z', end: '2027-01-01T11:00:00Z', recurrence: 'FREQ=WEEKLY' },
      /needs `timeZone`/
    ],
    [
      'an unknown time zone',
      { start: '2027-01-01T10:00:00Z', end: '2027-01-01T11:00:00Z', timeZone: 'Mars/Olympus' },
      /IANA time zone/
    ],
    [
      'a time zone on an all-day event',
      { start: '2027-01-01', end: '2027-01-02', timeZone: LONDON },
      /only to a timed/
    ],
    ['an invalid rule', { start: '2027-01-01', end: '2027-01-02', recurrence: 'FREQ=FORTNIGHTLY' }, /FREQ must be/],
    [
      'a timed UNTIL on an all-day series',
      { start: '2027-01-01', end: '2027-01-02', recurrence: 'FREQ=YEARLY;UNTIL=20300101T000000Z' },
      /all-day event repeats by dates/
    ]
  ])('refuses %s before calling Google', async (_label, args, message) => {
    const calendar = makeCalendar()
    calendarServiceMock.mockReturnValue(calendar)

    const r = await createEvent(cfg, { summary: 'S', ...args })
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toMatch(message)
    expect(calendar.events.insert).not.toHaveBeenCalled()
  })
})

describe('updateEvent recurrence', () => {
  it('sets recurrence on a timed event that already has a time zone', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(timedSeries({ recurrence: undefined }))
    calendar.events.patch.mockResolvedValue(timedSeries())
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'e1', recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=1'] })
    expect(r).not.toHaveProperty('isError')
    expect(calendar.events.patch).toHaveBeenCalledWith({
      calendarId: 'primary',
      eventId: 'e1',
      sendUpdates: 'none',
      requestBody: { recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=1'] }
    })
  })

  it('sets a time zone with a recurrence, on both ends', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(personal())
    calendar.events.patch.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    await updateEvent(cfg, { eventId: 'e1', recurrence: 'FREQ=WEEKLY;COUNT=4', timeZone: LONDON })
    expect(calendar.events.patch.mock.calls[0][0].requestBody).toEqual({
      start: { timeZone: LONDON },
      end: { timeZone: LONDON },
      recurrence: ['RRULE:FREQ=WEEKLY;COUNT=4']
    })
  })

  it('moves a series with a new time zone beside the new times', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(timedSeries())
    calendar.events.patch.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    await updateEvent(cfg, {
      eventId: 'e1',
      start: '2027-01-01T09:00:00',
      end: '2027-01-01T10:00:00',
      timeZone: 'Europe/Paris'
    })
    expect(calendar.events.patch.mock.calls[0][0].requestBody).toEqual({
      start: { dateTime: '2027-01-01T09:00:00', date: null, timeZone: 'Europe/Paris' },
      end: { dateTime: '2027-01-01T10:00:00', date: null, timeZone: 'Europe/Paris' }
    })
  })

  it('renames a series without re-checking its recurrence', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(timedSeries({ recurrence: ['RRULE:FREQ=DAILY;UNTIL=20301231T100000'] }))
    calendar.events.patch.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'e1', summary: 'Rent due' })
    expect(r).not.toHaveProperty('isError')
  })

  it('leaves an event with no start to Google', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue({ data: { id: 'e1', organizer: { self: true } } })
    calendar.events.patch.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'e1', recurrence: 'FREQ=DAILY' })
    expect(r).not.toHaveProperty('isError')
  })

  it.each([
    [
      'recurrence on one occurrence',
      timedSeries({ recurringEventId: 's1', recurrence: undefined }),
      { recurrence: 'FREQ=DAILY' },
      /one occurrence of the series s1/
    ],
    ['a repeating timed event with no time zone', personal(), { recurrence: 'FREQ=DAILY' }, /needs `timeZone`/],
    [
      'a time zone on an all-day event',
      personal({ start: { date: '2027-01-01' }, end: { date: '2027-01-02' } }),
      { timeZone: LONDON },
      /only to a timed/
    ],
    [
      'a time zone with new all-day dates',
      personal(),
      { start: '2027-01-01', end: '2027-01-02', timeZone: LONDON },
      /only to a timed/
    ],
    [
      'an all-day move that leaves a timed UNTIL',
      timedSeries({ recurrence: ['RRULE:FREQ=DAILY;UNTIL=20301231T100000Z'] }),
      { start: '2027-01-01', end: '2027-01-02' },
      /all-day event repeats by dates/
    ],
    [
      'new times on a series with no start or time zone',
      { data: { id: 'e1', organizer: { self: true }, recurrence: ['RRULE:FREQ=DAILY'] } },
      { start: '2027-01-01T10:00:00Z', end: '2027-01-01T11:00:00Z' },
      /needs `timeZone`/
    ]
  ])('refuses %s', async (_label, current, args, message) => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(current)
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'e1', ...args })
    expect(r).toHaveProperty('isError', true)
    expect(r.content[0].text).toMatch(message)
    expect(calendar.events.patch).not.toHaveBeenCalled()
  })

  it.each([
    ['an invalid rule', { recurrence: 'RRULE:COUNT=2' }, /needs FREQ/],
    ['an unknown time zone', { timeZone: 'Nowhere' }, /IANA time zone/]
  ])('refuses %s before reading the event', async (_label, args, message) => {
    const calendar = makeCalendar()
    calendarServiceMock.mockReturnValue(calendar)

    const r = await updateEvent(cfg, { eventId: 'e1', ...args })
    expect(r.content[0].text).toMatch(message)
    expect(calendar.events.get).not.toHaveBeenCalled()
  })
})

describe('deleteEvent series and occurrences', () => {
  const occurrence = (extra: Record<string, unknown> = {}) => ({
    id: 'e1_20270201T100000Z',
    summary: 'Rent',
    organizer: { self: true },
    recurringEventId: 'e1',
    ...extra
  })

  it('deletes a whole series after reading every occurrence, page by page', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(timedSeries())
    calendar.events.instances
      .mockResolvedValueOnce({ data: { items: [occurrence()], nextPageToken: 'p2' } })
      .mockResolvedValueOnce({ data: {} })
    calendar.events.delete.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await deleteEvent(cfg, { eventId: 'e1', dry_run: false })
    expect(JSON.parse(r.content[0].text)).toEqual({ eventId: 'e1', scope: 'series', dry_run: false, deleted: true })
    expect(calendar.events.instances).toHaveBeenNthCalledWith(1, {
      calendarId: 'primary',
      eventId: 'e1',
      maxResults: 2500,
      pageToken: undefined
    })
    expect(calendar.events.instances).toHaveBeenNthCalledWith(2, {
      calendarId: 'primary',
      eventId: 'e1',
      maxResults: 2500,
      pageToken: 'p2'
    })
    expect(calendar.events.delete).toHaveBeenCalledWith({ calendarId: 'primary', eventId: 'e1', sendUpdates: 'none' })
  })

  it('previews a series with its recurrence', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(timedSeries())
    calendar.events.instances.mockResolvedValue({ data: { items: [] } })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await deleteEvent(cfg, { eventId: 'e1', dry_run: true })
    const out = JSON.parse(r.content[0].text)
    expect(out).toMatchObject({ scope: 'series', dry_run: true, deleted: false })
    expect(out.would_delete.recurrence).toEqual(['RRULE:FREQ=MONTHLY;BYMONTHDAY=1'])
    expect(calendar.events.delete).not.toHaveBeenCalled()
  })

  it.each([
    [
      'with guests',
      occurrence({ attendees: [{ email: 'a@example.com' }] }),
      /occurrence e1_20270201T100000Z \("Rent"\) of the series e1 is a meeting/
    ],
    [
      'with no id, summary or organiser flag',
      { recurringEventId: 'e1' },
      /occurrence {2}\(""\) of the series e1 is a meeting/
    ]
  ])('refuses a series whose occurrence is a meeting %s, live or preview', async (_label, item, message) => {
    for (const dry_run of [false, true]) {
      const calendar = makeCalendar()
      calendar.events.get.mockResolvedValue(timedSeries())
      calendar.events.instances.mockResolvedValue({ data: { items: [occurrence(), item] } })
      calendarServiceMock.mockReturnValue(calendar)

      const r = await deleteEvent(cfg, { eventId: 'e1', dry_run })
      expect(r).toHaveProperty('isError', true)
      expect(r.content[0].text).toMatch(message)
      expect(calendar.events.delete).not.toHaveBeenCalled()
    }
  })

  it('refuses a series with more occurrences than it can check', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValue(timedSeries())
    calendar.events.instances.mockResolvedValue({ data: { items: [occurrence()], nextPageToken: 'more' } })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await deleteEvent(cfg, { eventId: 'e1', dry_run: false })
    expect(r.content[0].text).toMatch(/has more than 25000 occurrences/)
    expect(calendar.events.instances).toHaveBeenCalledTimes(MAX_INSTANCE_PAGES)
    expect(calendar.events.delete).not.toHaveBeenCalled()
  })

  it('deletes one occurrence after checking it and its series', async () => {
    const calendar = makeCalendar()
    calendar.events.get
      .mockResolvedValueOnce({ data: occurrence({ start: { dateTime: '2027-02-01T10:00:00Z', timeZone: LONDON } }) })
      .mockResolvedValueOnce(timedSeries())
    calendar.events.delete.mockResolvedValue({ data: {} })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await deleteEvent(cfg, { eventId: 'e1_20270201T100000Z', dry_run: false })
    expect(JSON.parse(r.content[0].text)).toEqual({
      eventId: 'e1_20270201T100000Z',
      scope: 'occurrence',
      recurringEventId: 'e1',
      dry_run: false,
      deleted: true
    })
    expect(calendar.events.get).toHaveBeenNthCalledWith(2, { calendarId: 'primary', eventId: 'e1' })
    expect(calendar.events.instances).not.toHaveBeenCalled()
    expect(calendar.events.delete).toHaveBeenCalledWith({
      calendarId: 'primary',
      eventId: 'e1_20270201T100000Z',
      sendUpdates: 'none'
    })
  })

  it('previews one occurrence with its series id', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValueOnce({ data: occurrence() }).mockResolvedValueOnce(timedSeries())
    calendarServiceMock.mockReturnValue(calendar)

    const r = await deleteEvent(cfg, { eventId: 'e1_20270201T100000Z', dry_run: true })
    expect(JSON.parse(r.content[0].text)).toMatchObject({
      scope: 'occurrence',
      recurringEventId: 'e1',
      dry_run: true,
      would_delete: { eventId: 'e1_20270201T100000Z', recurringEventId: 'e1' }
    })
    expect(calendar.events.delete).not.toHaveBeenCalled()
  })

  it.each(MEETINGS)('refuses an occurrence of a series that is %s, live or preview', async (_label, shape) => {
    for (const dry_run of [false, true]) {
      const calendar = makeCalendar()
      calendar.events.get.mockResolvedValueOnce({ data: occurrence() }).mockResolvedValueOnce(timedSeries(shape))
      calendarServiceMock.mockReturnValue(calendar)

      const r = await deleteEvent(cfg, { eventId: 'e1_20270201T100000Z', dry_run })
      expect(r).toHaveProperty('isError', true)
      expect(r.content[0].text).toMatch(/Refused: event e1 \("Doomed"\) is a meeting, and deleting an occurrence of it/)
      expect(calendar.events.delete).not.toHaveBeenCalled()
    }
  })

  it('refuses an occurrence that is itself a meeting, before reading its series', async () => {
    const calendar = makeCalendar()
    calendar.events.get.mockResolvedValueOnce({ data: occurrence({ attendees: [{ email: 'a@example.com' }] }) })
    calendarServiceMock.mockReturnValue(calendar)

    const r = await deleteEvent(cfg, { eventId: 'e1_20270201T100000Z', dry_run: true })
    expect(r.content[0].text).toMatch(/Refused: event e1_20270201T100000Z \("Rent"\) is a meeting/)
    expect(calendar.events.get).toHaveBeenCalledTimes(1)
  })
})
