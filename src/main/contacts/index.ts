/**
 * Google Contacts operations against the People v1 API. Each entry point takes
 * the loaded `Config` as its first argument and obtains an authenticated
 * People client via `peopleService(cfg.auth)`.
 *
 * Every read asks for the contact source alone, so what a caller sees is the
 * contact itself, the part these tools can change, and its etag is the one a
 * date update checks.
 */
import type { people_v1 } from 'googleapis'
import type { Config } from '../../config/index.js'
import { errorResult, jsonResult } from '../../utils/results.js'
import { peopleService } from '../google-client/index.js'

type Person = people_v1.Schema$Person
type ContactDate = people_v1.Schema$Date

const PERSON_FIELDS = 'names,emailAddresses,phoneNumbers,birthdays,events,metadata'
const CONTACT_SOURCES = ['READ_SOURCE_TYPE_CONTACT']

export type SortOrder =
  | 'FIRST_NAME_ASCENDING'
  | 'LAST_NAME_ASCENDING'
  | 'LAST_MODIFIED_ASCENDING'
  | 'LAST_MODIFIED_DESCENDING'

/** A significant date to set (`date`) or remove (`null`), named by its type. */
export interface DateChange {
  type: string
  date: string | null
}

const STALE =
  'The contact has changed since it was read, so nothing was written. ' +
  'Read it again with `gsuite_contact_get` and pass the new etag.'

// ── dates ──

const DATE_FORM = /^(?:(\d{4})|-)-(\d{2})-(\d{2})$/

const isLeap = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)

// With no year, 29 February is a real date: it is someone's birthday.
const daysIn = (month: number, year?: number) => {
  if (month === 2) return year === undefined || isLeap(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

/** `YYYY-MM-DD`, or `--MM-DD` when the year is unknown, to a People API date. */
const parseContactDate = (value: string): ContactDate => {
  const m = DATE_FORM.exec(value)
  const invalid = new Error(`Invalid date "${value}": use YYYY-MM-DD, or --MM-DD when the year is unknown.`)
  if (!m) throw invalid
  const year = m[1] === undefined ? undefined : Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (year === 0 || month < 1 || month > 12 || day < 1 || day > daysIn(month, year)) throw invalid
  return year === undefined ? { month, day } : { year, month, day }
}

const pad = (n: number, width: number) => String(n).padStart(width, '0')

/** The inverse of `parseContactDate`, also writing the partial dates Google can hold. */
const formatContactDate = (d: ContactDate | undefined): string | null => {
  const { year, month, day } = d ?? {}
  if (month && day)
    return year ? `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` : `--${pad(month, 2)}-${pad(day, 2)}`
  if (year && month) return `${pad(year, 4)}-${pad(month, 2)}`
  if (year) return pad(year, 4)
  return null
}

const birthdayText = (b: people_v1.Schema$Birthday): string | null => formatContactDate(b.date) ?? b.text ?? null

const birthdayOf = (p: Person): string | null => {
  const b = p.birthdays?.[0]
  return b ? birthdayText(b) : null
}

/** Every birthday entry, where a read shows only the first. */
const birthdaysOf = (p: Person) => (p.birthdays ?? []).map(birthdayText)

/** What a date update shows of a contact, before and after. */
const datesStateOf = (p: Person) => ({ birthday: birthdayOf(p), birthdays: birthdaysOf(p), dates: datesOf(p) })

const datesOf = (p: Person) => (p.events ?? []).map((e) => ({ type: e.type ?? '', date: formatContactDate(e.date) }))

const trimContact = (p: Person) => {
  const name = p.names?.[0]
  return {
    resourceName: p.resourceName ?? '',
    etag: p.etag ?? '',
    displayName: name?.displayName ?? '',
    givenName: name?.givenName ?? '',
    familyName: name?.familyName ?? '',
    emails: (p.emailAddresses ?? []).flatMap((e) => (e.value ? [e.value] : [])),
    phones: (p.phoneNumbers ?? []).flatMap((e) => (e.value ? [e.value] : [])),
    birthday: birthdayOf(p),
    dates: datesOf(p)
  }
}

// Google's predefined significant date types. Google recognises them only in
// lower case: any other casing would be stored as a custom label.
const PREDEFINED_TYPES = new Set(['anniversary', 'other'])

/**
 * Validate the significant dates a caller names, before any API call: each has
 * a type, no type is named twice (matched case-insensitively), and a birthday
 * goes through `birthday` rather than becoming a significant date. A
 * predefined type is written in Google's lower case; a custom label as given.
 */
const normaliseDates = (dates: DateChange[]) => {
  const seen = new Set<string>()
  return dates.map(({ type, date }) => {
    const name = type.trim()
    const key = name.toLowerCase()
    if (!name) throw new Error('Each significant date needs a type, such as `anniversary`.')
    if (key === 'birthday') throw new Error('Set a birthday with `birthday`, not as a significant date.')
    if (seen.has(key)) throw new Error(`Name each significant date type once: ${key}.`)
    seen.add(key)
    return { type: PREDEFINED_TYPES.has(key) ? key : name, key, date: date === null ? null : parseContactDate(date) }
  })
}

const typeKey = (e: people_v1.Schema$Event) => (e.type ?? '').toLowerCase()

/** The People API events for the dates being set; a removal adds none. */
const eventsFor = (changes: ReturnType<typeof normaliseDates>): people_v1.Schema$Event[] =>
  changes.flatMap((c) => (c.date ? [{ type: c.type, date: c.date }] : []))

// ── reads ──

export const listContacts = async (
  cfg: Config,
  { pageSize, pageToken, sortOrder }: { pageSize?: number; pageToken?: string; sortOrder?: SortOrder }
) => {
  try {
    const people = peopleService(cfg.auth)
    const res = await people.people.connections.list({
      resourceName: 'people/me',
      personFields: PERSON_FIELDS,
      pageSize: pageSize ?? 100,
      ...(pageToken ? { pageToken } : {}),
      sortOrder: sortOrder ?? 'FIRST_NAME_ASCENDING',
      sources: CONTACT_SOURCES
    })
    return jsonResult({
      contacts: (res.data.connections ?? []).map(trimContact),
      totalItems: res.data.totalItems ?? 0,
      ...(res.data.nextPageToken ? { nextPageToken: res.data.nextPageToken } : {})
    })
  } catch (err) {
    return errorResult('listing contacts', err)
  }
}

export const searchContacts = async (cfg: Config, { query, pageSize }: { query: string; pageSize?: number }) => {
  try {
    const people = peopleService(cfg.auth)
    // Google asks for an empty-query warm-up before a search so that its
    // search cache reflects recent changes, such as a contact just created.
    await people.people.searchContacts({ query: '', readMask: PERSON_FIELDS, sources: CONTACT_SOURCES })
    const res = await people.people.searchContacts({
      query,
      readMask: PERSON_FIELDS,
      pageSize: pageSize ?? 10,
      sources: CONTACT_SOURCES
    })
    return jsonResult({ contacts: (res.data.results ?? []).map((r) => trimContact(r.person ?? {})) })
  } catch (err) {
    return errorResult('searching contacts', err)
  }
}

export const getContact = async (cfg: Config, { resourceName }: { resourceName: string }) => {
  try {
    const people = peopleService(cfg.auth)
    const res = await people.people.get({ resourceName, personFields: PERSON_FIELDS, sources: CONTACT_SOURCES })
    return jsonResult(trimContact(res.data))
  } catch (err) {
    return errorResult('getting contact', err)
  }
}

// ── writes ──

/**
 * Set or clear a contact's birthday and its significant dates by type,
 * changing nothing else. The caller's etag must match the contact as read
 * here, and the write carries the read's contact source, whose etag Google
 * checks in turn, so a contact changed elsewhere is never overwritten.
 */
export const updateContactDates = async (
  cfg: Config,
  {
    resourceName,
    etag,
    birthday,
    dates,
    replace_all,
    dry_run
  }: {
    resourceName: string
    etag: string
    birthday?: string | null
    dates?: DateChange[]
    replace_all?: boolean
    dry_run?: boolean
  }
) => {
  try {
    if (birthday === undefined && !dates?.length) {
      throw new Error('Name a birthday or at least one significant date to change.')
    }
    // Validate every date before any API call.
    const birthdayDate = typeof birthday === 'string' ? parseContactDate(birthday) : birthday
    const changes = normaliseDates(dates ?? [])

    const people = peopleService(cfg.auth)
    const current = (await people.people.get({ resourceName, personFields: PERSON_FIELDS, sources: CONTACT_SOURCES }))
      .data
    if (current.etag !== etag) throw new Error(STALE)
    const sources = (current.metadata?.sources ?? []).filter((s) => s.type === 'CONTACT')
    if (sources.length === 0) throw new Error(`${resourceName} is not a contact, so its dates cannot be changed.`)

    // updateContact replaces each field it is told to update, so only the
    // fields named are sent, and the events list keeps every other date.
    const fields: string[] = []
    const requestBody: Person = { etag, metadata: { sources } }
    let replaced = 0
    if (birthdayDate !== undefined) {
      // A contact can hold several birthdays, and the one given replaces them
      // all, so collapsing them needs the caller's say-so as a date type does.
      const count = current.birthdays?.length ?? 0
      if (count > 1 && !replace_all) {
        throw new Error(
          `The contact has ${count} birthdays, so nothing was written. ` +
            'Pass `replace_all: true` to replace or remove all of them, or change them one by one in Google Contacts.'
        )
      }
      replaced += count
      fields.push('birthdays')
      requestBody.birthdays = birthdayDate === null ? [] : [{ date: birthdayDate }]
    }
    if (changes.length > 0) {
      fields.push('events')
      const events = current.events ?? []
      // A contact can hold several dates of one type. Collapsing them into the
      // one date given loses the rest, so that needs the caller's say-so.
      for (const { key } of changes) {
        const matches = events.filter((e) => typeKey(e) === key).length
        if (matches > 1 && !replace_all) {
          throw new Error(
            `The contact has ${matches} significant dates of type ${key}, so nothing was written. ` +
              'Pass `replace_all: true` to replace or remove all of them, or change them one by one in Google Contacts.'
          )
        }
        replaced += matches
      }
      // Every date of a type not named is sent back exactly as Google returned
      // it, including one with no date value, so nothing else is lost or altered.
      const named = new Set(changes.map((c) => c.key))
      const kept = events.filter((e) => !named.has(typeKey(e)))
      requestBody.events = [...kept, ...eventsFor(changes)]
    }

    const before = datesStateOf(current)
    if (dry_run) {
      const after = {
        ...(requestBody.birthdays
          ? { birthday: birthdayOf(requestBody), birthdays: birthdaysOf(requestBody) }
          : { birthday: before.birthday, birthdays: before.birthdays }),
        dates: requestBody.events ? datesOf(requestBody) : before.dates
      }
      return jsonResult({ resourceName, etag, dry_run: true, updated: false, replaced, before, after })
    }
    const res = await people.people.updateContact({
      resourceName,
      updatePersonFields: fields.join(','),
      personFields: PERSON_FIELDS,
      sources: CONTACT_SOURCES,
      requestBody
    })
    return jsonResult({
      resourceName,
      etag: res.data.etag ?? '',
      dry_run: false,
      updated: true,
      replaced,
      before,
      after: datesStateOf(res.data)
    })
  } catch (err) {
    return errorResult('updating contact dates', err)
  }
}

export const createContact = async (
  cfg: Config,
  {
    givenName,
    familyName,
    emails,
    phones,
    birthday,
    dates
  }: {
    givenName: string
    familyName?: string
    emails?: string[]
    phones?: string[]
    birthday?: string
    dates?: { type: string; date: string }[]
  }
) => {
  try {
    const requestBody: Person = { names: [familyName ? { givenName, familyName } : { givenName }] }
    if (emails?.length) requestBody.emailAddresses = emails.map((value) => ({ value }))
    if (phones?.length) requestBody.phoneNumbers = phones.map((value) => ({ value }))
    if (birthday !== undefined) requestBody.birthdays = [{ date: parseContactDate(birthday) }]
    const events = eventsFor(normaliseDates(dates ?? []))
    if (events.length > 0) requestBody.events = events
    const people = peopleService(cfg.auth)
    const res = await people.people.createContact({
      personFields: PERSON_FIELDS,
      sources: CONTACT_SOURCES,
      requestBody
    })
    return jsonResult(trimContact(res.data))
  } catch (err) {
    return errorResult('creating contact', err)
  }
}
