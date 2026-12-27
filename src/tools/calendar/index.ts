import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { Config } from '../../config/index.js'
import {
  createEvent,
  deleteEvent,
  getEvent,
  listCalendars,
  listEvents,
  MAX_RECURRENCE_LINES,
  MAX_REMINDER_MINUTES,
  MAX_REMINDER_OVERRIDES,
  updateEvent
} from '../../main/calendar/index.js'
import { DESTRUCTIVE_REMOTE, READ_ONLY_REMOTE, WRITE_IDEMPOTENT_REMOTE, WRITE_REMOTE } from '../../utils/annotations.js'
import { shortTextSchema } from '../../utils/schemas.js'

// ── input schema primitives ──

// Calendar ids are email-shaped (`primary`, `foo@group.calendar.google.com`),
// so the Gmail idSchema alphabet is too narrow; length-capped free text.
const calendarIdSchema = shortTextSchema
  .min(1)
  .describe('Calendar id (from `gsuite_calendar_calendars_list`); defaults to `primary`.')

// Event ids fit the base32hex-ish `[a-v0-9_]` alphabet; the shared idSchema
// alphabet is a superset, so reuse its shape here via a local pattern.
const eventIdSchema = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[A-Za-z0-9_@.-]+$/, 'must contain only letters, digits, underscore, hyphen, dot, or @')
  .describe('Event id (from `gsuite_calendar_events_list`).')

// RFC 3339 timestamps for event start/end and window bounds.
const rfc3339Schema = shortTextSchema.min(1)

// An event boundary: a bare ISO date makes an all-day event, a timestamp a
// timed one. main/calendar validates the shape and the start/end pairing.
const boundarySchema = shortTextSchema.min(1)

const showAsSchema = z
  .enum(['free', 'busy'])
  .describe('How the event shows to anyone checking availability: `free` or `busy` (Google’s default).')

const remindersSchema = z
  .object({
    useDefault: z
      .boolean()
      .optional()
      .describe('Use the calendar’s default reminders. Defaults to true without overrides and false with them.'),
    overrides: z
      .array(
        z
          .object({
            method: z.enum(['popup', 'email']).describe('`popup` notification or `email` to the calendar’s owner.'),
            minutes: z
              .number()
              .int()
              .min(0)
              .max(MAX_REMINDER_MINUTES)
              .describe(`Minutes before the start, 0 to ${MAX_REMINDER_MINUTES} (four weeks).`)
          })
          .strict()
      )
      .max(MAX_REMINDER_OVERRIDES)
      .optional()
      .describe(
        `This event's own reminders, at most ${MAX_REMINDER_OVERRIDES}. An empty list with \`useDefault: false\` means no reminders.`
      )
  })
  .strict()
  .describe(
    'Per-event reminders. Omit to keep the calendar’s default (on create) or the current reminders (on update).'
  )

const recurrenceSchema = z
  .union([shortTextSchema.min(1), z.array(shortTextSchema.min(1)).min(1).max(MAX_RECURRENCE_LINES)])
  .describe(
    `How the event repeats: an RRULE such as \`FREQ=MONTHLY;BYMONTHDAY=1\` or \`FREQ=YEARLY\`, or Google’s recurrence list of up to ${MAX_RECURRENCE_LINES} lines, each \`RRULE:\`, \`EXRULE:\`, \`RDATE\` or \`EXDATE\` (e.g. \`["RRULE:FREQ=WEEKLY;BYDAY=MO", "EXDATE:20270104T100000Z"]\`). FREQ is DAILY, WEEKLY, MONTHLY or YEARLY. An all-day series uses dates (\`UNTIL=20301231\`, \`EXDATE;VALUE=DATE:20270101\`), a timed one UTC date-times (\`UNTIL=20301231T235959Z\`) and needs \`timeZone\`.`
  )

const timeZoneSchema = shortTextSchema
  .min(1)
  .describe(
    'IANA time zone for a timed event, e.g. `Europe/London`, set on both start and end. Required for a repeating timed event, which Google expands in it; refused on an all-day event.'
  )

// ── output schemas ──
// Each mirrors the exact shape the matching main/calendar handler returns via
// jsonResult, so clients can validate structuredContent (workspace MCP §12,
// spec 2025-11-25 SHOULD). Defined inline in this coverage-excluded wiring layer.

const listCalendarsOutput = z.object({
  calendars: z.array(z.object({ id: z.string(), summary: z.string(), primary: z.boolean().optional() }))
})

// The trimmed event projection shared by list/get/create/update responses.
const eventRow = z.object({
  eventId: z.string(),
  summary: z.string(),
  start: z.string(),
  end: z.string(),
  allDay: z.boolean(),
  status: z.string(),
  showAs: z.enum(['free', 'busy']),
  location: z.string().optional(),
  recurrence: z.array(z.string()).optional(),
  recurringEventId: z.string().optional(),
  timeZone: z.string().optional()
})

const listEventsOutput = z.object({ events: z.array(eventRow) })

const getEventOutput = eventRow.extend({
  description: z.string(),
  attendees: z.array(z.string()),
  reminders: z.object({
    useDefault: z.boolean(),
    overrides: z.array(z.object({ method: z.string(), minutes: z.number() }))
  })
})

// dry-run preview vs the actual delete confirmation. Modelled as one object
// (not a union) so the SDK can normalise it to an object outputSchema; the
// dry-run-only `would_delete` field is optional.
const deleteEventOutput = z.object({
  eventId: z.string(),
  scope: z.enum(['single', 'series', 'occurrence']),
  recurringEventId: z.string().optional(),
  dry_run: z.boolean(),
  deleted: z.boolean(),
  would_delete: eventRow.optional()
})

export const registerCalendarTools = (server: McpServer, cfg: Config): void => {
  server.registerTool(
    'gsuite_calendar_calendars_list',
    {
      description: 'List the calendars on the user’s calendar list. Returns `{calendars: [{id, summary, primary?}]}`.',
      inputSchema: z.object({}).strict(),
      outputSchema: listCalendarsOutput,
      annotations: READ_ONLY_REMOTE
    },
    () => listCalendars(cfg)
  )

  server.registerTool(
    'gsuite_calendar_event_create',
    {
      description:
        'Create a personal event with no attendees. Never sends an invitation: the server is draft-only, so attendees are not accepted and Google is told to send no updates. `start`/`end` are both RFC 3339 timestamps for a timed event (the calendar’s timezone applies when the offset is omitted) or both ISO dates for an all-day event, whose end date is exclusive (a one-day event on 24 December ends `2026-12-25`); the end must be after the start. `showAs` sets free or busy, and `reminders` sets the event’s own popup or email reminders (the calendar’s default otherwise). `recurrence` makes it repeat (an RRULE or Google’s list of RRULE/EXRULE/RDATE/EXDATE lines), validated before Google is called; a repeating timed event needs `timeZone`. Returns the created event’s trimmed projection, with `recurrence` and `timeZone` when set.',
      inputSchema: z
        .object({
          calendarId: calendarIdSchema.optional(),
          summary: shortTextSchema.min(1).describe('Event title.'),
          start: boundarySchema.describe(
            'Start: an RFC 3339 timestamp (e.g. `2026-07-09T10:00:00+01:00`) or, for an all-day event, an ISO date (e.g. `2026-07-09`).'
          ),
          end: boundarySchema.describe(
            'End, the same kind as `start`: a timestamp, or an exclusive ISO date (the day after the last day).'
          ),
          description: shortTextSchema.optional(),
          location: shortTextSchema.optional(),
          showAs: showAsSchema.optional(),
          reminders: remindersSchema.optional(),
          recurrence: recurrenceSchema.optional(),
          timeZone: timeZoneSchema.optional()
        })
        .strict(),
      outputSchema: eventRow,
      annotations: WRITE_REMOTE
    },
    (args) => createEvent(cfg, args)
  )

  server.registerTool(
    'gsuite_calendar_event_delete',
    {
      description:
        'Delete a personal event: a one-off event, a whole series (pass the series id, `recurringEventId`), or one occurrence of a series (pass the occurrence’s own id from `gsuite_calendar_events_list`). Refused for a meeting (any event with attendees, or one this calendar did not organise): an occurrence is refused when it or its series is one, and a series when any of its occurrences is. Google is told to send no updates, so no one is notified. `dry_run` defaults to true — callers must pass `dry_run: false` to actually delete; dry-run fetches the event and returns its trimmed projection in `would_delete` without calling the delete API. `scope` says which kind of delete it is.',
      inputSchema: z
        .object({
          calendarId: calendarIdSchema.optional(),
          eventId: eventIdSchema.describe(
            'Event id: a one-off event, a series (deletes every occurrence) or one occurrence (deletes that one).'
          ),
          dry_run: z
            .boolean()
            .default(true)
            .describe('Preview only; do not delete. Default true — pass false to actually delete.')
        })
        .strict(),
      outputSchema: deleteEventOutput,
      annotations: DESTRUCTIVE_REMOTE
    },
    (args) => deleteEvent(cfg, args)
  )

  server.registerTool(
    'gsuite_calendar_event_get',
    {
      description:
        'Get a single event, including its description, attendee emails, whether it shows as `free` or `busy`, its reminders, and for a series its `recurrence` lines and `timeZone` (an occurrence carries its series id in `recurringEventId`).',
      inputSchema: z
        .object({
          calendarId: calendarIdSchema.optional(),
          eventId: eventIdSchema
        })
        .strict(),
      outputSchema: getEventOutput,
      annotations: READ_ONLY_REMOTE
    },
    (args) => getEvent(cfg, args)
  )

  server.registerTool(
    'gsuite_calendar_event_update',
    {
      description:
        'Update a personal event with patch semantics — only the fields provided change. Refused for a meeting (any event with attendees, or one this calendar did not organise), and Google is told to send no updates, so no one is notified. Attendees cannot be set. `start`/`end` take an RFC 3339 timestamp or, for an all-day event, an exclusive ISO date; a new boundary must be the same kind as the other one and the end after the start, so turning a timed event into an all-day one (or back) takes both. `showAs` sets free or busy; `reminders` replaces the event’s reminders, and `{useDefault: true}` returns it to the calendar’s default. `recurrence` replaces a series’ rules or makes a one-off event repeat; it is refused on one occurrence (change the series by its `recurringEventId`), and a repeating timed event needs a `timeZone`, given here or already on the event. `timeZone` sets the zone of a timed event’s start and end. Returns the updated event’s trimmed projection.',
      inputSchema: z
        .object({
          calendarId: calendarIdSchema.optional(),
          eventId: eventIdSchema,
          summary: shortTextSchema.min(1).optional(),
          start: boundarySchema.optional().describe('New start: an RFC 3339 timestamp or an ISO date (all-day).'),
          end: boundarySchema.optional().describe('New end: an RFC 3339 timestamp or an exclusive ISO date (all-day).'),
          description: shortTextSchema.optional(),
          location: shortTextSchema.optional(),
          showAs: showAsSchema.optional(),
          reminders: remindersSchema.optional(),
          recurrence: recurrenceSchema.optional(),
          timeZone: timeZoneSchema.optional()
        })
        .strict(),
      outputSchema: eventRow,
      annotations: WRITE_IDEMPOTENT_REMOTE
    },
    (args) => updateEvent(cfg, args)
  )

  server.registerTool(
    'gsuite_calendar_events_list',
    {
      description:
        'List events on a calendar, ordered by start time (recurring events are expanded into instances). Returns trimmed events `{id → eventId, summary, start, end, allDay, status, showAs, location?, recurringEventId?, timeZone?}`, where an occurrence of a series carries the series id in `recurringEventId` (get that id for its `recurrence`); `start`/`end` are RFC 3339 timestamps, or bare dates when `allDay` is true (the end date is exclusive), and `showAs` is `free` or `busy`.',
      inputSchema: z
        .object({
          calendarId: calendarIdSchema.optional(),
          timeMin: rfc3339Schema
            .optional()
            .describe('Lower bound (exclusive) on end time, RFC 3339 (e.g. `2026-07-08T00:00:00Z`).'),
          timeMax: rfc3339Schema.optional().describe('Upper bound (exclusive) on start time, RFC 3339.'),
          query: shortTextSchema.min(1).optional().describe('Free-text search over event fields.'),
          maxResults: z
            .number()
            .int()
            .positive()
            .max(2500)
            .optional()
            .describe('Max events to return (Calendar default 250, max 2500).')
        })
        .strict(),
      outputSchema: listEventsOutput,
      annotations: READ_ONLY_REMOTE
    },
    (args) => listEvents(cfg, args)
  )
}
