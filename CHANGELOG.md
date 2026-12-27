# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.13.0] - 2026-12-27

Calendar events can repeat, and deleting one can take a whole series or a single occurrence.

### Added

- `gsuite_calendar_event_create` and `gsuite_calendar_event_update` take `recurrence`: an RRULE such as `FREQ=MONTHLY;BYMONTHDAY=1` or `FREQ=YEARLY`, or Google's recurrence list of up to 20 `RRULE:`, `EXRULE:`, `RDATE` and `EXDATE` lines. Every line is validated before Google is called, including FREQ, each rule part's range, COUNT beside UNTIL, and dates in an all-day series against date-times, with a UTC UNTIL, in a timed one. Update refuses `recurrence` on one occurrence of a series.
- `gsuite_calendar_event_create` and `gsuite_calendar_event_update` take `timeZone`, an IANA name set on the event's start and end. A repeating timed event needs one, given or already on the event; an all-day event refuses one.
- Every trimmed event carries `recurrence` for a series, `recurringEventId` for one occurrence of a series and `timeZone` when the event has one, in `gsuite_calendar_events_list`, `gsuite_calendar_event_get` and the write responses.

### Changed

- `gsuite_calendar_event_delete` deletes a whole series when given its id and one occurrence when given that occurrence's id, and returns `scope` (`single`, `series` or `occurrence`) and, for an occurrence, `recurringEventId`. An occurrence is refused when its series is a meeting as well as when it is one, and a series when any occurrence is a meeting or there are more than 25,000 occurrences to check, previews included. No change of OAuth scope: the `calendar` scope already covers these.

## [0.12.1] - 2026-12-23

### Fixed

- Saving tokens no longer fails with ENOENT when the token store's folder is missing: the folder is now created (recursive, mode 0700) before the temporary file is written. An existing folder keeps its permissions.

## [0.12.0] - 2026-12-04

Google Contacts joins the server, so a person's birthday and significant dates, such as an anniversary, can live on their contact. **Re-consent needed:** the default scopes now include `contacts`, so enable the People API, declare the scope on the consent screen and sign in again with `gsuite_auth_start`; until then the contacts tools return 403 and every other tool works as before.

### Added

- `gsuite_contacts_list`, `gsuite_contacts_search` and `gsuite_contact_get` read Google Contacts through the People API, each contact with its `etag`, names, emails, phones, `birthday` and significant `dates`, as `YYYY-MM-DD` or `--MM-DD` when the year is unknown, or as Google holds them when partial or free text. Paging the list needs the same `pageSize` and `sortOrder` with each `pageToken`.
- `gsuite_contact_dates_update`, at `write`, sets or clears a contact's birthday and its significant dates by type. It requires the contact's `etag` and refuses the write when the contact has changed since it was read, changes only the dates named, sending other dates back exactly as read and keeping every other field, and previews with `dry_run: true`. It writes Google's `anniversary` and `other` in lower case, refuses to fold several birthdays, or several dates of one type, into one unless given `replace_all: true`, reports how many birthday entries and dates it `replaced`, and lists every previous birthday entry in `before.birthdays`.
- `gsuite_contact_create`, at `write`, creates a contact with a name and, optionally, emails, phones, a birthday and significant dates.
- The gated read-only probe, `self:test:integration:readonly`, lists one contact and reads it alone with the same fields, failing with `etag` if the two etags differ, so the etag the date update checks can be proven against Google.

### Changed

- `GSUITE_DEFAULT_SCOPES` adds `https://www.googleapis.com/auth/contacts`.
- A 403 for a token missing a scope, worded "insufficient authentication scopes" or Gmail's older "Insufficient Permission", now carries the same `gsuite_auth_start` hint as a 401. When `MCP_GSUITE_SCOPES` leaves out the scope the tool needs, the hint names that scope and says to add it, rather than to sign in again.
- The audit log redacts a contact's names, emails, phones, birthday and significant dates in every tool's arguments, string by string, keeping ids such as `resourceName` and `etag` and the arguments' shape.

## [0.11.0] - 2026-12-03

Calendar writes gain all-day entries, free or busy, and reminders, and attachment saves move into configured roots. **Breaking** for any configuration without `MCP_GSUITE_SAVE_ROOTS`: from this release every `gsuite_email_attachment_save` is refused until at least one root is set, and nothing is saved to `~/Downloads`.

### Added

- `gsuite_calendar_event_create` and `gsuite_calendar_event_update` take ISO dates for `start` and `end` to make an all-day event, whose end date is exclusive; they refuse a date paired with a timestamp, an impossible date or time, and an end that is not after the start, checking a single new boundary on update against the event's other one.
- `gsuite_calendar_event_create` and `gsuite_calendar_event_update` take `showAs` (`free` or `busy`) and `reminders` (`useDefault` and up to five `popup` or `email` overrides, 0 to 40320 minutes before); without `reminders` the calendar's default applies.
- `gsuite_calendar_event_get` returns `showAs` and `reminders`.
- Every trimmed event, in `gsuite_calendar_events_list` and in the create, update and delete-preview responses, carries `showAs` (`free` or `busy`) and `allDay`, true when the event's `start` is a date.
- `MCP_GSUITE_SAVE_ROOTS` lists the directories `gsuite_email_attachment_save` may write into, separated by the OS path delimiter, with a leading `~` expanded.
- `gsuite_email_attachment_save` takes an optional `directory`, such as a folder in a sources store, which must resolve inside a save root after symlinks; `outputPath` resolves against it and must stay inside it.
- `gsuite_email_attachment_save` returns `saveRoot` and `directory`, relative to that root, and the audit log records both as the event's `target`.

### Changed

- `start` and `end` on the calendar writes must be an RFC 3339 timestamp, with seconds, or an ISO date; anything else is refused before Google is called.
- **Breaking:** `gsuite_email_attachment_save` no longer writes beneath `MCP_GSUITE_DOWNLOAD_PATH` or defaults to `~/Downloads`. It saves into the first entry of `MCP_GSUITE_SAVE_ROOTS` unless given a `directory`, and with no roots configured it refuses every save, so set the variable before upgrading. It refuses a `..` segment in `outputPath` or `directory`, and never creates a missing root. `MCP_GSUITE_DOWNLOAD_PATH` still governs `gsuite_email_message_raw` and draft attachment reads.

## [0.10.0] - 2026-11-24

The server stays draft-only for mail, and its calendar writes now notify no one.

### Changed

- Every Calendar write passes `sendUpdates: "none"`.
- `gsuite_calendar_event_create` refuses attendees, so it never sends an invitation.
- `gsuite_calendar_event_update` and `gsuite_calendar_event_delete` refuse a meeting, meaning any event with attendees or one this calendar did not organise, in a delete preview as well as a live call, so neither sends an update or a cancellation.

### Removed

- The `attendees` argument of `gsuite_calendar_event_create` and `gsuite_calendar_event_update`.

### Added

- The protected list: `MCP_GSUITE_PROTECTED_FILE` names a per-account TOML file of labels, held by id with their subtrees, that every mail-changing tool refuses to touch with `PROTECTED_REFUSED`; `gsuite_email_protected_list` reports it, and an unusable file blocks those writes.
- `gsuite_email_messages_search` takes `metadataOnly`, which returns headers and labels without the snippet.
- Consolidated Google email, calendar, and Drive access.
