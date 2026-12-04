import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '../../config/index.js'

// No test reaches Google: the People client is replaced by a stub per test.
vi.mock('../google-client/index.js', () => ({
  peopleService: vi.fn()
}))

const client = await import('../google-client/index.js')
const { createContact, getContact, listContacts, searchContacts, updateContactDates } = await import('./index.js')

const peopleServiceMock = client.peopleService as ReturnType<typeof vi.fn>

const cfg = { auth: {} } as unknown as Config

const PERSON_FIELDS = 'names,emailAddresses,phoneNumbers,birthdays,events,metadata'
const CONTACT_SOURCES = ['READ_SOURCE_TYPE_CONTACT']

const makePeople = () => ({
  people: {
    get: vi.fn(),
    searchContacts: vi.fn(),
    updateContact: vi.fn(),
    createContact: vi.fn(),
    connections: { list: vi.fn() }
  }
})

type People = ReturnType<typeof makePeople>
let people: People

const textOf = (r: { content: { text: string }[] }) => r.content[0].text
const json = (r: { content: { text: string }[] }) => JSON.parse(textOf(r))

// A contact as the People API returns it, with its contact source and etags.
const ada = (overrides: Record<string, unknown> = {}) => ({
  resourceName: 'people/c111',
  etag: '%EgUBAgMEBy4aBAECBQci',
  metadata: { sources: [{ type: 'CONTACT', id: '111', etag: '#src-etag' }] },
  names: [{ displayName: 'Ada Lovelace', givenName: 'Ada', familyName: 'Lovelace' }],
  emailAddresses: [{ value: 'ada@example.com' }, {}],
  phoneNumbers: [{ value: '+44 20 7946 0000' }],
  birthdays: [{ date: { year: 1815, month: 12, day: 10 } }],
  events: [
    { type: 'anniversary', formattedType: 'Anniversary', date: { year: 1835, month: 7, day: 8 } },
    { type: 'Name day', date: { month: 3, day: 1 } }
  ],
  ...overrides
})

beforeEach(() => {
  people = makePeople()
  peopleServiceMock.mockReset()
  peopleServiceMock.mockReturnValue(people)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('getContact', () => {
  it('returns the trimmed contact with its etag, birthday and significant dates', async () => {
    people.people.get.mockResolvedValue({ data: ada() })

    const r = await getContact(cfg, { resourceName: 'people/c111' })

    expect(people.people.get).toHaveBeenCalledWith({
      resourceName: 'people/c111',
      personFields: PERSON_FIELDS,
      sources: CONTACT_SOURCES
    })
    expect(json(r)).toEqual({
      resourceName: 'people/c111',
      etag: '%EgUBAgMEBy4aBAECBQci',
      displayName: 'Ada Lovelace',
      givenName: 'Ada',
      familyName: 'Lovelace',
      emails: ['ada@example.com'],
      phones: ['+44 20 7946 0000'],
      birthday: '1815-12-10',
      dates: [
        { type: 'anniversary', date: '1835-07-08' },
        { type: 'Name day', date: '--03-01' }
      ]
    })
  })

  it('defaults a sparse contact and formats partial and text-only dates', async () => {
    people.people.get.mockResolvedValueOnce({ data: {} })
    expect(json(await getContact(cfg, { resourceName: 'people/c1' }))).toEqual({
      resourceName: '',
      etag: '',
      displayName: '',
      givenName: '',
      familyName: '',
      emails: [],
      phones: [],
      birthday: null,
      dates: []
    })

    people.people.get.mockResolvedValueOnce({
      data: {
        names: [{}],
        phoneNumbers: [{}],
        birthdays: [{ text: 'early spring' }],
        events: [
          { date: { year: 2001, month: 4 } },
          { type: 'other', date: { year: 1999 } },
          { type: 'other', date: {} },
          {}
        ]
      }
    })
    const sparse = json(await getContact(cfg, { resourceName: 'people/c1' }))
    expect(sparse.birthday).toBe('early spring')
    expect(sparse.phones).toEqual([])
    expect(sparse.dates).toEqual([
      { type: '', date: '2001-04' },
      { type: 'other', date: '1999' },
      { type: 'other', date: null },
      { type: '', date: null }
    ])

    people.people.get.mockResolvedValueOnce({ data: { birthdays: [{}] } })
    expect(json(await getContact(cfg, { resourceName: 'people/c1' })).birthday).toBeNull()
  })

  it('reports an API failure as an error result', async () => {
    people.people.get.mockRejectedValue({ response: { status: 404, data: { error: { message: 'Not found' } } } })
    const r = await getContact(cfg, { resourceName: 'people/c404' })
    expect(r).toMatchObject({ isError: true })
    expect(textOf(r)).toBe('Error getting contact: HTTP 404: Not found')
  })
})

describe('listContacts', () => {
  it('lists the contacts sorted by first name, with the total and the next page token', async () => {
    people.people.connections.list.mockResolvedValue({
      data: { connections: [ada()], totalItems: 13, nextPageToken: 'next-1' }
    })

    const r = json(await listContacts(cfg, {}))

    expect(people.people.connections.list).toHaveBeenCalledWith({
      resourceName: 'people/me',
      personFields: PERSON_FIELDS,
      pageSize: 100,
      sortOrder: 'FIRST_NAME_ASCENDING',
      sources: CONTACT_SOURCES
    })
    expect(r.totalItems).toBe(13)
    expect(r.nextPageToken).toBe('next-1')
    expect(r.contacts.map((c: { displayName: string }) => c.displayName)).toEqual(['Ada Lovelace'])
  })

  it('passes the page size, page token and sort order through, and omits a missing next page token', async () => {
    people.people.connections.list.mockResolvedValue({ data: {} })

    const r = json(await listContacts(cfg, { pageSize: 5, pageToken: 'tok', sortOrder: 'LAST_MODIFIED_DESCENDING' }))

    expect(people.people.connections.list).toHaveBeenCalledWith({
      resourceName: 'people/me',
      personFields: PERSON_FIELDS,
      pageSize: 5,
      pageToken: 'tok',
      sortOrder: 'LAST_MODIFIED_DESCENDING',
      sources: CONTACT_SOURCES
    })
    expect(r).toEqual({ contacts: [], totalItems: 0 })
  })

  it('reports an API failure as an error result', async () => {
    people.people.connections.list.mockRejectedValue(new Error('boom'))
    expect(textOf(await listContacts(cfg, {}))).toBe('Error listing contacts: boom')
  })
})

describe('searchContacts', () => {
  it('warms the search cache with an empty query, then searches', async () => {
    people.people.searchContacts
      .mockResolvedValueOnce({ data: {} })
      .mockResolvedValueOnce({ data: { results: [{ person: ada() }, {}] } })

    const r = json(await searchContacts(cfg, { query: 'Ada' }))

    expect(people.people.searchContacts).toHaveBeenNthCalledWith(1, {
      query: '',
      readMask: PERSON_FIELDS,
      sources: CONTACT_SOURCES
    })
    expect(people.people.searchContacts).toHaveBeenNthCalledWith(2, {
      query: 'Ada',
      readMask: PERSON_FIELDS,
      pageSize: 10,
      sources: CONTACT_SOURCES
    })
    expect(r.contacts.map((c: { resourceName: string }) => c.resourceName)).toEqual(['people/c111', ''])
  })

  it('passes the page size through and returns no contacts when nothing matches', async () => {
    people.people.searchContacts.mockResolvedValue({ data: {} })
    const r = json(await searchContacts(cfg, { query: 'Nobody', pageSize: 30 }))
    expect(people.people.searchContacts).toHaveBeenLastCalledWith(expect.objectContaining({ pageSize: 30 }))
    expect(r).toEqual({ contacts: [] })
  })

  it('reports an API failure as an error result', async () => {
    people.people.searchContacts.mockRejectedValue(new Error('boom'))
    expect(textOf(await searchContacts(cfg, { query: 'Ada' }))).toBe('Error searching contacts: boom')
  })
})

describe('updateContactDates', () => {
  const ETAG = '%EgUBAgMEBy4aBAECBQci'

  it('changes only the named significant date, keeps the others, and carries the contact source etag', async () => {
    people.people.get.mockResolvedValue({ data: ada() })
    people.people.updateContact.mockResolvedValue({
      data: ada({
        etag: '%new',
        events: [
          { type: 'Name day', date: { month: 3, day: 1 } },
          { type: 'anniversary', date: { year: 1835, month: 7, day: 9 } }
        ]
      })
    })

    const r = await updateContactDates(cfg, {
      resourceName: 'people/c111',
      etag: ETAG,
      dates: [{ type: 'anniversary', date: '1835-07-09' }]
    })

    expect(people.people.get).toHaveBeenCalledWith({
      resourceName: 'people/c111',
      personFields: PERSON_FIELDS,
      sources: CONTACT_SOURCES
    })
    expect(people.people.updateContact).toHaveBeenCalledWith({
      resourceName: 'people/c111',
      updatePersonFields: 'events',
      personFields: PERSON_FIELDS,
      sources: CONTACT_SOURCES,
      requestBody: {
        etag: ETAG,
        metadata: { sources: [{ type: 'CONTACT', id: '111', etag: '#src-etag' }] },
        events: [
          { type: 'Name day', date: { month: 3, day: 1 } },
          { type: 'anniversary', date: { year: 1835, month: 7, day: 9 } }
        ]
      }
    })
    // Only the events field is sent: names, emails, phones and the birthday are untouched.
    const body = people.people.updateContact.mock.calls[0][0].requestBody
    expect(Object.keys(body).sort()).toEqual(['etag', 'events', 'metadata'])
    expect(json(r)).toEqual({
      resourceName: 'people/c111',
      etag: '%new',
      dry_run: false,
      updated: true,
      replaced: 1,
      before: {
        birthday: '1815-12-10',
        birthdays: ['1815-12-10'],
        dates: [
          { type: 'anniversary', date: '1835-07-08' },
          { type: 'Name day', date: '--03-01' }
        ]
      },
      after: {
        birthday: '1815-12-10',
        birthdays: ['1815-12-10'],
        dates: [
          { type: 'Name day', date: '--03-01' },
          { type: 'anniversary', date: '1835-07-09' }
        ]
      }
    })
  })

  it('sets the birthday alone without sending the significant dates', async () => {
    people.people.get.mockResolvedValue({ data: ada({ birthdays: undefined }) })
    people.people.updateContact.mockResolvedValue({ data: {} })

    const r = json(await updateContactDates(cfg, { resourceName: 'people/c111', etag: ETAG, birthday: '--12-10' }))

    const call = people.people.updateContact.mock.calls[0][0]
    expect(call.updatePersonFields).toBe('birthdays')
    expect(call.requestBody.birthdays).toEqual([{ date: { month: 12, day: 10 } }])
    expect(call.requestBody).not.toHaveProperty('events')
    expect(r.before.birthday).toBeNull()
    expect(r.before.birthdays).toEqual([])
    expect(r).toMatchObject({
      etag: '',
      updated: true,
      replaced: 0,
      after: { birthday: null, birthdays: [], dates: [] }
    })
  })

  it('clears the birthday and removes a significant date when given null', async () => {
    people.people.get.mockResolvedValue({ data: ada() })
    people.people.updateContact.mockResolvedValue({ data: ada({ birthdays: [], events: [] }) })

    await updateContactDates(cfg, {
      resourceName: 'people/c111',
      etag: ETAG,
      birthday: null,
      dates: [{ type: 'ANNIVERSARY', date: null }]
    })

    const call = people.people.updateContact.mock.calls[0][0]
    expect(call.updatePersonFields).toBe('birthdays,events')
    expect(call.requestBody.birthdays).toEqual([])
    // The type matches case-insensitively; the other date stays.
    expect(call.requestBody.events).toEqual([{ type: 'Name day', date: { month: 3, day: 1 } }])
  })

  it('adds a significant date to a contact with none, keeping an untyped date', async () => {
    people.people.get.mockResolvedValueOnce({ data: ada({ events: undefined }) })
    people.people.updateContact.mockResolvedValue({ data: {} })
    await updateContactDates(cfg, {
      resourceName: 'people/c111',
      etag: ETAG,
      dates: [{ type: ' anniversary ', date: '2010-06-12' }]
    })
    expect(people.people.updateContact.mock.calls[0][0].requestBody.events).toEqual([
      { type: 'anniversary', date: { year: 2010, month: 6, day: 12 } }
    ])

    people.people.get.mockResolvedValueOnce({ data: ada({ events: [{ date: { month: 1, day: 2 } }] }) })
    await updateContactDates(cfg, {
      resourceName: 'people/c111',
      etag: ETAG,
      dates: [{ type: 'anniversary', date: '2010-06-12' }]
    })
    expect(people.people.updateContact.mock.calls[1][0].requestBody.events).toEqual([
      { date: { month: 1, day: 2 } },
      { type: 'anniversary', date: { year: 2010, month: 6, day: 12 } }
    ])
  })

  it("writes Google's predefined types in lower case and keeps a custom label as given", async () => {
    people.people.get.mockResolvedValue({ data: ada({ events: [] }) })
    people.people.updateContact.mockResolvedValue({ data: {} })

    await updateContactDates(cfg, {
      resourceName: 'people/c111',
      etag: ETAG,
      dates: [
        { type: 'Anniversary', date: '2010-06-12' },
        { type: ' OTHER ', date: '--01-01' },
        { type: 'Name Day', date: '--03-01' }
      ]
    })

    expect(people.people.updateContact.mock.calls[0][0].requestBody.events).toEqual([
      { type: 'anniversary', date: { year: 2010, month: 6, day: 12 } },
      { type: 'other', date: { month: 1, day: 1 } },
      { type: 'Name Day', date: { month: 3, day: 1 } }
    ])
  })

  describe('when a named type matches more than one date', () => {
    const twoAnniversaries = () =>
      ada({
        events: [
          { type: 'anniversary', date: { year: 1835, month: 7, day: 8 } },
          { type: 'Anniversary', date: { year: 1840, month: 1, day: 1 } },
          { type: 'Name day', date: { month: 3, day: 1 } }
        ]
      })

    it.each([
      ['setting', '2010-06-12'],
      ['removing', null]
    ])('refuses %s the type without `replace_all`, writing nothing', async (_what, date) => {
      people.people.get.mockResolvedValue({ data: twoAnniversaries() })

      for (const flags of [{}, { replace_all: false }, { dry_run: true }]) {
        const r = await updateContactDates(cfg, {
          resourceName: 'people/c111',
          etag: ETAG,
          dates: [{ type: 'anniversary', date }],
          ...flags
        })
        expect(r).toMatchObject({ isError: true })
        expect(textOf(r)).toMatch(/2 significant dates of type anniversary/)
        expect(textOf(r)).toMatch(/nothing was written/)
        expect(textOf(r)).toMatch(/`replace_all: true`/)
      }
      expect(people.people.updateContact).not.toHaveBeenCalled()
    })

    it('replaces every date of the type with `replace_all: true` and reports how many', async () => {
      people.people.get.mockResolvedValue({ data: twoAnniversaries() })
      people.people.updateContact.mockResolvedValue({ data: {} })

      const r = json(
        await updateContactDates(cfg, {
          resourceName: 'people/c111',
          etag: ETAG,
          dates: [{ type: 'anniversary', date: '2010-06-12' }],
          replace_all: true
        })
      )

      expect(people.people.updateContact.mock.calls[0][0].requestBody.events).toEqual([
        { type: 'Name day', date: { month: 3, day: 1 } },
        { type: 'anniversary', date: { year: 2010, month: 6, day: 12 } }
      ])
      expect(r).toMatchObject({ updated: true, replaced: 2 })

      const preview = json(
        await updateContactDates(cfg, {
          resourceName: 'people/c111',
          etag: ETAG,
          dates: [{ type: 'anniversary', date: null }],
          replace_all: true,
          dry_run: true
        })
      )
      expect(preview).toMatchObject({ dry_run: true, replaced: 2, after: { dates: [{ type: 'Name day' }] } })
    })
  })

  describe('when the contact holds more than one birthday', () => {
    const severalBirthdays = () =>
      ada({ birthdays: [{ date: { year: 1815, month: 12, day: 10 } }, { text: 'early December' }, {}] })

    it.each([
      ['setting', '1815-12-10'],
      ['clearing', null]
    ])('refuses %s the birthday without `replace_all`, writing nothing', async (_what, birthday) => {
      people.people.get.mockResolvedValue({ data: severalBirthdays() })

      for (const flags of [{}, { replace_all: false }, { dry_run: true }]) {
        const r = await updateContactDates(cfg, { resourceName: 'people/c111', etag: ETAG, birthday, ...flags })
        expect(r).toMatchObject({ isError: true })
        expect(textOf(r)).toMatch(/3 birthdays/)
        expect(textOf(r)).toMatch(/nothing was written/)
        expect(textOf(r)).toMatch(/`replace_all: true`/)
      }
      expect(people.people.updateContact).not.toHaveBeenCalled()
    })

    it('replaces every birthday with `replace_all: true`, counting them and returning each one before', async () => {
      people.people.get.mockResolvedValue({ data: severalBirthdays() })
      people.people.updateContact.mockResolvedValue({ data: ada({ birthdays: [{ date: { month: 12, day: 10 } }] }) })

      const r = json(
        await updateContactDates(cfg, {
          resourceName: 'people/c111',
          etag: ETAG,
          birthday: '--12-10',
          replace_all: true
        })
      )

      const call = people.people.updateContact.mock.calls[0][0]
      expect(call.updatePersonFields).toBe('birthdays')
      expect(call.requestBody.birthdays).toEqual([{ date: { month: 12, day: 10 } }])
      expect(r).toMatchObject({
        updated: true,
        replaced: 3,
        before: { birthday: '1815-12-10', birthdays: ['1815-12-10', 'early December', null] },
        after: { birthday: '--12-10', birthdays: ['--12-10'] }
      })

      const preview = json(
        await updateContactDates(cfg, {
          resourceName: 'people/c111',
          etag: ETAG,
          birthday: null,
          replace_all: true,
          dry_run: true
        })
      )
      expect(preview).toMatchObject({ dry_run: true, replaced: 3, after: { birthday: null, birthdays: [] } })
      expect(preview.before.birthdays).toHaveLength(3)
    })

    it('leaves several birthdays alone when only significant dates are named', async () => {
      people.people.get.mockResolvedValue({ data: severalBirthdays() })
      people.people.updateContact.mockResolvedValue({ data: {} })

      const r = json(
        await updateContactDates(cfg, {
          resourceName: 'people/c111',
          etag: ETAG,
          dates: [{ type: 'other', date: '--01-01' }]
        })
      )

      expect(people.people.updateContact.mock.calls[0][0].requestBody).not.toHaveProperty('birthdays')
      expect(r.replaced).toBe(0)
    })
  })

  it('keeps a date with no date value exactly as Google returned it', async () => {
    const dateless = { type: 'other', formattedType: 'Other', metadata: { source: { type: 'CONTACT', id: '111' } } }
    const custom = { type: 'Name day', formattedType: 'Name day', date: { month: 3, day: 1 } }
    people.people.get.mockResolvedValue({ data: ada({ events: [dateless, custom, {}] }) })
    people.people.updateContact.mockResolvedValue({ data: {} })

    const r = json(
      await updateContactDates(cfg, {
        resourceName: 'people/c111',
        etag: ETAG,
        dates: [{ type: 'anniversary', date: '2010-06-12' }]
      })
    )

    const events = people.people.updateContact.mock.calls[0][0].requestBody.events
    expect(events).toEqual([dateless, custom, {}, { type: 'anniversary', date: { year: 2010, month: 6, day: 12 } }])
    // The kept entries are sent as read: no `date: undefined` is added to them.
    expect(events[0]).not.toHaveProperty('date')
    expect(r.replaced).toBe(0)
  })

  it('refuses a stale etag without writing', async () => {
    people.people.get.mockResolvedValue({ data: ada({ etag: '%changed' }) })

    const r = await updateContactDates(cfg, {
      resourceName: 'people/c111',
      etag: ETAG,
      birthday: '1815-12-10'
    })

    expect(r).toMatchObject({ isError: true })
    expect(textOf(r)).toMatch(/changed since it was read/)
    expect(textOf(r)).toMatch(/gsuite_contact_get/)
    expect(people.people.updateContact).not.toHaveBeenCalled()
  })

  it('refuses a person with no contact source without writing', async () => {
    people.people.get.mockResolvedValueOnce({ data: ada({ metadata: { sources: [{ type: 'PROFILE' }] } }) })
    const r = await updateContactDates(cfg, { resourceName: 'people/c111', etag: ETAG, birthday: '1815-12-10' })
    expect(textOf(r)).toMatch(/not a contact/)

    people.people.get.mockResolvedValueOnce({ data: ada({ metadata: undefined }) })
    const r2 = await updateContactDates(cfg, { resourceName: 'people/c111', etag: ETAG, birthday: '1815-12-10' })
    expect(textOf(r2)).toMatch(/not a contact/)
    expect(people.people.updateContact).not.toHaveBeenCalled()
  })

  it('previews the change on a dry run without writing', async () => {
    people.people.get.mockResolvedValue({ data: ada() })

    const r = json(
      await updateContactDates(cfg, {
        resourceName: 'people/c111',
        etag: ETAG,
        birthday: '1815-12-11',
        dates: [{ type: 'Name day', date: null }],
        dry_run: true
      })
    )

    expect(people.people.updateContact).not.toHaveBeenCalled()
    expect(r).toEqual({
      resourceName: 'people/c111',
      etag: ETAG,
      dry_run: true,
      updated: false,
      // The one birthday replaced and the one Name day removed.
      replaced: 2,
      before: {
        birthday: '1815-12-10',
        birthdays: ['1815-12-10'],
        dates: [
          { type: 'anniversary', date: '1835-07-08' },
          { type: 'Name day', date: '--03-01' }
        ]
      },
      after: { birthday: '1815-12-11', birthdays: ['1815-12-11'], dates: [{ type: 'anniversary', date: '1835-07-08' }] }
    })
  })

  it('previews a change to one field and keeps the other as it is', async () => {
    people.people.get.mockResolvedValue({ data: ada() })

    const birthdayOnly = json(
      await updateContactDates(cfg, { resourceName: 'people/c111', etag: ETAG, birthday: null, dry_run: true })
    )
    expect(birthdayOnly.after).toEqual({ birthday: null, birthdays: [], dates: birthdayOnly.before.dates })

    const datesOnly = json(
      await updateContactDates(cfg, {
        resourceName: 'people/c111',
        etag: ETAG,
        dates: [{ type: 'other', date: '--01-01' }],
        dry_run: true
      })
    )
    expect(datesOnly.after.birthday).toBe('1815-12-10')
    expect(datesOnly.after.birthdays).toEqual(['1815-12-10'])
    expect(datesOnly.after.dates).toEqual([...datesOnly.before.dates, { type: 'other', date: '--01-01' }])
    expect(people.people.updateContact).not.toHaveBeenCalled()
  })

  it.each([
    [{}, /Name a birthday or at least one significant date/],
    [{ dates: [] }, /Name a birthday or at least one significant date/],
    [{ birthday: '1815-13-01' }, /Invalid date "1815-13-01"/],
    [{ birthday: '1815-02-29' }, /Invalid date "1815-02-29"/],
    [{ birthday: '0000-01-01' }, /Invalid date "0000-01-01"/],
    [{ birthday: '10 Dec 1815' }, /use YYYY-MM-DD, or --MM-DD/],
    [{ dates: [{ type: 'anniversary', date: '2010-04-31' }] }, /Invalid date "2010-04-31"/],
    [{ dates: [{ type: '  ', date: '2010-06-12' }] }, /needs a type/],
    [{ dates: [{ type: 'birthday', date: '2010-06-12' }] }, /Set a birthday with `birthday`/],
    [
      {
        dates: [
          { type: 'Anniversary', date: '2010-06-12' },
          { type: 'anniversary', date: null }
        ]
      },
      /Name each significant date type once: anniversary/
    ]
  ])('refuses %j before any API call', async (args, message) => {
    const r = await updateContactDates(cfg, { resourceName: 'people/c111', etag: ETAG, ...args })
    expect(r).toMatchObject({ isError: true })
    expect(textOf(r)).toMatch(message)
    expect(peopleServiceMock).not.toHaveBeenCalled()
  })

  it('accepts a leap day with no year and in a leap year', async () => {
    people.people.get.mockResolvedValue({ data: ada() })
    people.people.updateContact.mockResolvedValue({ data: {} })
    await updateContactDates(cfg, { resourceName: 'people/c111', etag: ETAG, birthday: '--02-29' })
    await updateContactDates(cfg, { resourceName: 'people/c111', etag: ETAG, birthday: '2000-02-29' })
    expect(people.people.updateContact.mock.calls.map((c) => c[0].requestBody.birthdays)).toEqual([
      [{ date: { month: 2, day: 29 } }],
      [{ date: { year: 2000, month: 2, day: 29 } }]
    ])
    const refused = await updateContactDates(cfg, { resourceName: 'people/c111', etag: ETAG, birthday: '1900-02-29' })
    expect(textOf(refused)).toMatch(/Invalid date "1900-02-29"/)
  })

  it("reports Google's own stale-write refusal as an error result", async () => {
    people.people.get.mockResolvedValue({ data: ada() })
    people.people.updateContact.mockRejectedValue({
      response: {
        status: 400,
        data: { error: { message: 'Request person.etag is different than the current person.etag' } }
      }
    })
    const r = await updateContactDates(cfg, { resourceName: 'people/c111', etag: ETAG, birthday: '1815-12-10' })
    expect(textOf(r)).toBe(
      'Error updating contact dates: HTTP 400: Request person.etag is different than the current person.etag'
    )
  })
})

describe('createContact', () => {
  it('creates a contact with the given name only', async () => {
    people.people.createContact.mockResolvedValue({ data: ada({ birthdays: [], events: [] }) })

    const r = json(await createContact(cfg, { givenName: 'Ada' }))

    expect(people.people.createContact).toHaveBeenCalledWith({
      personFields: PERSON_FIELDS,
      sources: CONTACT_SOURCES,
      requestBody: { names: [{ givenName: 'Ada' }] }
    })
    expect(r).toMatchObject({ resourceName: 'people/c111', etag: '%EgUBAgMEBy4aBAECBQci', birthday: null, dates: [] })
  })

  it('creates a contact with emails, phones, a birthday and significant dates', async () => {
    people.people.createContact.mockResolvedValue({ data: ada() })

    await createContact(cfg, {
      givenName: 'Ada',
      familyName: 'Lovelace',
      emails: ['ada@example.com'],
      phones: ['+44 20 7946 0000'],
      birthday: '1815-12-10',
      dates: [{ type: 'anniversary', date: '1835-07-08' }]
    })

    expect(people.people.createContact.mock.calls[0][0].requestBody).toEqual({
      names: [{ givenName: 'Ada', familyName: 'Lovelace' }],
      emailAddresses: [{ value: 'ada@example.com' }],
      phoneNumbers: [{ value: '+44 20 7946 0000' }],
      birthdays: [{ date: { year: 1815, month: 12, day: 10 } }],
      events: [{ type: 'anniversary', date: { year: 1835, month: 7, day: 8 } }]
    })
  })

  it("writes Google's predefined types in lower case", async () => {
    people.people.createContact.mockResolvedValue({ data: {} })
    await createContact(cfg, { givenName: 'Ada', dates: [{ type: 'ANNIVERSARY', date: '1835-07-08' }] })
    expect(people.people.createContact.mock.calls[0][0].requestBody.events).toEqual([
      { type: 'anniversary', date: { year: 1835, month: 7, day: 8 } }
    ])
  })

  it('leaves out empty email and phone lists', async () => {
    people.people.createContact.mockResolvedValue({ data: {} })
    await createContact(cfg, { givenName: 'Ada', emails: [], phones: [], dates: [] })
    expect(people.people.createContact.mock.calls[0][0].requestBody).toEqual({ names: [{ givenName: 'Ada' }] })
  })

  it('refuses an invalid date before any API call', async () => {
    const r = await createContact(cfg, { givenName: 'Ada', dates: [{ type: 'anniversary', date: '1835-02-30' }] })
    expect(textOf(r)).toMatch(/^Error creating contact: Invalid date "1835-02-30"/)
    expect(peopleServiceMock).not.toHaveBeenCalled()
  })

  it('reports an API failure as an error result', async () => {
    people.people.createContact.mockRejectedValue(new Error('boom'))
    expect(textOf(await createContact(cfg, { givenName: 'Ada' }))).toBe('Error creating contact: boom')
  })
})
