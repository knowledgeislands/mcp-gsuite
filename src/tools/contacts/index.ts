import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { Config } from '../../config/index.js'
import {
  createContact,
  getContact,
  listContacts,
  searchContacts,
  updateContactDates
} from '../../main/contacts/index.js'
import { READ_ONLY_REMOTE, WRITE_IDEMPOTENT_REMOTE, WRITE_REMOTE } from '../../utils/annotations.js'
import { shortTextSchema } from '../../utils/schemas.js'

// ── output schemas ──
// Each mirrors the exact shape the matching main/contacts handler returns via
// jsonResult, so clients can validate structuredContent. Defined inline in this
// coverage-excluded wiring layer, matching the sibling convention.

const dateEntry = z.object({ type: z.string(), date: z.string().nullable() })

const contactOutput = z.object({
  resourceName: z.string(),
  etag: z.string(),
  displayName: z.string(),
  givenName: z.string(),
  familyName: z.string(),
  emails: z.array(z.string()),
  phones: z.array(z.string()),
  birthday: z.string().nullable(),
  dates: z.array(dateEntry)
})

const listContactsOutput = z.object({
  contacts: z.array(contactOutput),
  totalItems: z.number(),
  nextPageToken: z.string().optional()
})

const searchContactsOutput = z.object({ contacts: z.array(contactOutput) })

const datesState = z.object({
  birthday: z.string().nullable(),
  birthdays: z.array(z.string().nullable()),
  dates: z.array(dateEntry)
})

const updateDatesOutput = z.object({
  resourceName: z.string(),
  etag: z.string(),
  dry_run: z.boolean(),
  updated: z.boolean(),
  replaced: z.number(),
  before: datesState,
  after: datesState
})

// ── input schemas ──

// A contact's resource name, as `gsuite_contacts_list` and `_search` return it.
const resourceNameSchema = z
  .string()
  .max(256)
  .regex(/^people\/[A-Za-z0-9_-]+$/, 'must be a contact resource name such as `people/c1234567890`')
  .describe('Contact resource name, such as `people/c1234567890`, from `gsuite_contacts_list` or `_search`.')

// People API etags are base64 with a leading `%`.
const etagSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9%#+/=_-]+$/, 'must be the etag `gsuite_contact_get` returned')
  .describe('The contact’s `etag` from `gsuite_contact_get`, `_list` or `_search`; a stale etag is refused.')

const contactDateSchema = z
  .string()
  .regex(/^(\d{4}|-)-\d{2}-\d{2}$/, 'must be YYYY-MM-DD, or --MM-DD when the year is unknown')

const dateTypeSchema = z
  .string()
  .min(1)
  .max(128)
  .describe(
    'Significant date type: `anniversary`, `other` (written in lower case whatever the casing given), or a custom label such as `Name day`.'
  )

const pageTokenSchema = z.string().min(1).max(4096)

export const registerContactTools = (server: McpServer, cfg: Config): void => {
  server.registerTool(
    'gsuite_contact_create',
    {
      description:
        'Create a Google Contact with a given name and, optionally, a family name, emails, phones, a birthday and significant dates. It does not check for an existing contact first, so search before creating. Returns the new contact in the shape of `gsuite_contact_get`.',
      inputSchema: z
        .object({
          givenName: shortTextSchema.min(1).max(256).describe('Given (first) name.'),
          familyName: shortTextSchema.min(1).max(256).optional().describe('Family (last) name.'),
          emails: z.array(shortTextSchema.min(1).max(320)).max(20).optional().describe('Email addresses.'),
          phones: z.array(shortTextSchema.min(1).max(64)).max(20).optional().describe('Phone numbers.'),
          birthday: contactDateSchema.optional().describe('Birthday, `YYYY-MM-DD` or `--MM-DD`.'),
          dates: z
            .array(z.object({ type: dateTypeSchema, date: contactDateSchema }).strict())
            .max(20)
            .optional()
            .describe('Significant dates, each type named once.')
        })
        .strict(),
      outputSchema: contactOutput,
      annotations: WRITE_REMOTE
    },
    (args) => createContact(cfg, args)
  )

  server.registerTool(
    'gsuite_contact_dates_update',
    {
      description:
        'Set or clear a contact’s birthday and significant dates, such as an anniversary, changing nothing else on the contact. Requires the `etag` from a read; if the contact has changed since, the write is refused. `birthday` sets the birthday, or clears it with `null`. Each `dates` entry sets the date of its type, replacing the date of that type, or removes it with `date: null`; types match without regard to case, and dates of other types are kept exactly as they are. When the contact holds more than one birthday and `birthday` is given, or more than one date of a named type, the call is refused unless `replace_all: true`, which replaces or removes all of them. Dates are `YYYY-MM-DD`, or `--MM-DD` when the year is unknown. `dry_run: true` returns the change without writing. Returns `{resourceName, etag, dry_run, updated, replaced, before, after}`: `before` and `after` each carry `birthday`, every birthday entry in `birthdays`, and `dates`; `replaced` counts the existing birthday entries and significant dates replaced or removed, and `etag` is the new one after a write.',
      inputSchema: z
        .object({
          resourceName: resourceNameSchema,
          etag: etagSchema,
          birthday: contactDateSchema.nullable().optional().describe('The birthday to set, or `null` to clear it.'),
          dates: z
            .array(
              z
                .object({
                  type: dateTypeSchema,
                  date: contactDateSchema.nullable().describe('The date to set, or `null` to remove this type.')
                })
                .strict()
            )
            .max(20)
            .optional()
            .describe('Significant dates to set or remove, each type named once.'),
          replace_all: z
            .boolean()
            .optional()
            .describe(
              'Replace or remove every existing birthday, or every existing date of a named type, when the contact holds more than one (default false, which refuses).'
            ),
          dry_run: z.boolean().optional().describe('Preview the change without writing (default false).')
        })
        .strict(),
      outputSchema: updateDatesOutput,
      annotations: WRITE_IDEMPOTENT_REMOTE
    },
    (args) => updateContactDates(cfg, args)
  )

  server.registerTool(
    'gsuite_contact_get',
    {
      description:
        'Get one contact: `resourceName`, `etag`, names, emails, phones, `birthday` and significant `dates`. Dates are `YYYY-MM-DD` or `--MM-DD`, but Google can also hold a partial date (`YYYY-MM` or `YYYY`), a significant date with no date (`null`), and a free-text birthday such as `early spring`, which are returned as they are. Pass its `etag` to `gsuite_contact_dates_update`.',
      inputSchema: z.object({ resourceName: resourceNameSchema }).strict(),
      outputSchema: contactOutput,
      annotations: READ_ONLY_REMOTE
    },
    (args) => getContact(cfg, args)
  )

  server.registerTool(
    'gsuite_contacts_list',
    {
      description:
        'List Google Contacts, sorted by first name by default. Each contact carries its `resourceName`, `etag`, names, emails, phones, `birthday` and significant `dates` (`[{type, date}]`), with dates as `YYYY-MM-DD`, or `--MM-DD` when the year is unknown; a date can also be partial (`YYYY-MM` or `YYYY`) or `null`, and a birthday free text, as Google holds it. Returns `{contacts, totalItems, nextPageToken?}`; pass `nextPageToken` back as `pageToken` for the next page, repeating the same `pageSize` and `sortOrder`, which Google requires to match the first call.',
      inputSchema: z
        .object({
          pageSize: z
            .number()
            .int()
            .positive()
            .max(1000)
            .optional()
            .describe('Contacts per page (default 100, max 1000).'),
          pageToken: pageTokenSchema
            .optional()
            .describe('`nextPageToken` from the previous page; repeat the same `pageSize` and `sortOrder` with it.'),
          sortOrder: z
            .enum([
              'FIRST_NAME_ASCENDING',
              'LAST_NAME_ASCENDING',
              'LAST_MODIFIED_ASCENDING',
              'LAST_MODIFIED_DESCENDING'
            ])
            .optional()
            .describe('Sort order (default `FIRST_NAME_ASCENDING`).')
        })
        .strict(),
      outputSchema: listContactsOutput,
      annotations: READ_ONLY_REMOTE
    },
    (args) => listContacts(cfg, args)
  )

  server.registerTool(
    'gsuite_contacts_search',
    {
      description:
        'Search Google Contacts by a prefix of a name, email, phone or other field (`Ada` matches "Ada Lovelace"). Returns `{contacts}` in the same shape as `gsuite_contacts_list`, whose dates and birthdays can be partial or free text.',
      inputSchema: z
        .object({
          query: shortTextSchema.min(1).max(256).describe('Prefix to match, such as a first name.'),
          pageSize: z
            .number()
            .int()
            .positive()
            .max(30)
            .optional()
            .describe('Most contacts to return (default 10, max 30).')
        })
        .strict(),
      outputSchema: searchContactsOutput,
      annotations: READ_ONLY_REMOTE
    },
    (args) => searchContacts(cfg, args)
  )
}
