# Everyday use

Use this guide once the server is connected and authenticated. It covers the work the tool surface is actually shaped for, and the handful of behaviours that surprise people. You do not call these tools directly — you ask your MCP client for an outcome and it chooses them — so what follows is written as the ask, then what happens underneath.

The running server's `tools/list` response is authoritative for the complete tool surface. `README.md` carries the readable inventory with each tool's access level and semantics.

## Triage by sender

> "Find all unread emails from `notifications@github.com` from the last 30 days and archive them."

The client searches with `gsuite_email_messages_search` using the Gmail query `from:notifications@github.com is:unread newer_than:30d` to collect message ids, then passes the whole batch to `gsuite_email_messages_batch_modify` to drop the `INBOX` label — one round trip for up to 1000 messages rather than one call each.

Search results are paginated: a response carries `nextPageToken` when more remain, and the client passes it back as `pageToken`. If a sweep looks suspiciously small, it may simply be the first page.

## Resume mailbox acquisition

Read `gsuite_email_history_checkpoint` before a complete mailbox search, retaining its exact decimal `historyId` outside the server. Complete the search, then call `gsuite_email_history_list` with that `startHistoryId`. The response separates added/deleted messages from added/removed labels. If it has `nextPageToken`, pass that token with the same start ID and continue until no token remains; only then save the final returned `historyId` as the next checkpoint. This catches changes that happened while the full search was running.

For later runs, list history from the saved checkpoint and drain all pages again. If Gmail reports a 404 for an expired or invalid ID, get a fresh checkpoint before a new complete search, then replay history from that checkpoint. The server does not persist cursors, choose a replacement ID, or claim a partial page is a complete sync.

## Draft a contextual reply

> "Find the meeting invite from Alice yesterday and draft a reply confirming I'll be there at 2pm."

The client locates the thread with `gsuite_email_messages_search`, reads the headers with `gsuite_email_message_get`, then calls `gsuite_email_draft_create` with `replyToMessageId` set. The draft inherits `In-Reply-To`, the References chain, the thread id, and a `Re:` subject, so it lands in the right conversation rather than starting a new one.

Ask for a reply-all and `to` becomes the original From plus To, and `cc` the original Cc, with your own address removed from both so you do not email yourself. Anything you specify explicitly wins over the automatic population.

**The draft is not sent.** This server has no send tool at any access level. The draft appears in Gmail, you read it, and you press Send. That is the deliberate boundary, not a missing feature.

## Find what needs attention

> "Show me unread threads with attachments from this week."

`gsuite_email_threads_search` with `is:unread has:attachment newer_than:7d` returns structured rows per thread — subject, from, snippet, label ids, message count, attachment counts — rather than free-form prose. Thread granularity is usually what you want for triage; message granularity is what you want when acting on one specific email.

## Bulk relabel

> "Move every message labelled `newsletter` from before 2026 to my `reading-list/archive` label and drop `newsletter`."

The client resolves both label ids with `gsuite_email_labels_list`, searches with `label:newsletter before:2026/01/01`, and applies the add and the remove in a single `gsuite_email_messages_batch_modify` call.

**A label name containing spaces needs care.** Gmail's `q` operator only matches the hyphenated form, so `label:Matters/Criminal - False Allegations` unquoted matches nothing at all — silently, with no error. Two things work:

- Pass the exact label id via the `labelIds` parameter on `gsuite_email_messages_search` or `gsuite_email_threads_search`. This is the reliable route.
- Quote the name in the query: `label:"Matters/Criminal - False Allegations"`. The server rewrites a quoted name into the form Gmail expects.

If a filter returns zero results and you are sure it should not, suspect the label name before suspecting the mailbox.

## Handle attachments

Ask for an attachment and the client picks between three tools. `gsuite_email_attachment_metadata` returns the filename, MIME type and size without downloading any bytes — the right first move for anything that might be large. `gsuite_email_attachment_get` downloads it and returns the bytes inline. `gsuite_email_attachment_save` writes it to a new file at `outputPath` instead, inside the `directory` you name or else the first save root; it needs the `write` access level, because it writes to disk, and it refuses to overwrite a file that is already there.

Inline responses are capped at 256 KiB by default, because the encoded form travels through the MCP response envelope. Above that, the download has to go to disk with `gsuite_email_attachment_save`. Saved attachments are confined to the directories in `MCP_GSUITE_SAVE_ROOTS`, which are the `sources-fam` then the `sources-personal` sources store, as [Configure the server](configuration.md#choose-the-save-roots) sets out, and nothing is saved until at least one is configured: there is no default to `~/Downloads`. Name a `directory` inside a root to choose where the file goes; a path that escapes the roots, lexically or through a symlink, is rejected. The response reports the root and the directory relative to it, and so does the audit log.

For a whole message as a file, `gsuite_email_message_raw` writes RFC 2822 source to a new `.eml` path beneath `MCP_GSUITE_DOWNLOAD_PATH` without the body ever passing through the response. It needs the `write` access level, because it writes to disk, and it refuses to overwrite a file that is already there.

## Delete, and what deletion means

Trashing is recoverable: `gsuite_email_message_trash` and `gsuite_email_thread_trash` use Gmail's trash operation, and the messages sit in Trash for around thirty days. Permanent deletion of messages and threads is not exposed by this server at any access level.

Three tools genuinely destroy something and are registered only at `MCP_GSUITE_ACCESS_LEVEL=destructive`: deleting a user label, deleting a draft, and deleting a calendar event. Deleting a label removes it from every message that carried it; the messages themselves are untouched.

Calendar deletion asks twice by design — `gsuite_calendar_event_delete` defaults to `dry_run: true` and returns the event it would delete. Only an explicit `dry_run: false` removes it. A meeting is refused, in a preview as well, because deleting it would tell its attendees or organiser. Give a series' id to delete the whole series, or one occurrence's id from `gsuite_calendar_events_list` to delete only that date; the preview's `scope` says which. A series is refused when any of its occurrences has guests, and an occurrence when its series is a meeting.

## Beyond email

> "What's on my calendar next Tuesday?"

`gsuite_calendar_events_list` returns events ordered by start time, with recurring events expanded into instances, and marks each as `allDay` or not and as `free` or `busy` in `showAs`. Creating and updating events takes RFC 3339 timestamps; a timestamp without an offset is interpreted in the calendar's own timezone, which is usually what you meant but worth knowing when the answer looks an hour out.

> "Block out 24 to 26 December as a holiday, show me as free, and remind me by email a week before."

An all-day event takes ISO dates instead of timestamps, and its end date is the day after the last day, as in Google's own API: 24 to 26 December is `start: "2026-12-24"`, `end: "2026-12-27"`. `showAs: "free"` keeps the time open to anyone checking your availability. `reminders` sets the event's own popup or email reminders, up to five of them and at most four weeks ahead; leave it out and the calendar's default reminders apply. `gsuite_calendar_events_list` reads back the dates and free or busy, and `gsuite_calendar_event_get` reads all three.

> "Remind me to pay the rent on the first of every month, and add my sister's birthday every year."

`recurrence` makes an event repeat: an RRULE such as `FREQ=MONTHLY;BYMONTHDAY=1` or `FREQ=YEARLY`, or a list of `RRULE:`, `EXRULE:`, `RDATE` and `EXDATE` lines to add or skip dates. A repeating timed event needs `timeZone`, such as `Europe/London`, so it keeps its time across clock changes; an all-day one, such as a birthday, needs none. `gsuite_calendar_events_list` shows each occurrence with its series id in `recurringEventId`, and `gsuite_calendar_event_get` on that id reads the series' `recurrence` back.

Calendar writes never notify anyone: an event is created without attendees, and an update or delete refuses any meeting, so invite people and change meetings in Google Calendar itself.

> "Read the totals from my budget spreadsheet."

`gsuite_drive_files_list` finds the file — filter by name substring or by the spreadsheet MIME type — then `gsuite_sheet_get` returns the sheet titles and grid dimensions you need to build an A1 range, and `gsuite_sheet_values_get` reads it. Writing back with `gsuite_sheet_values_update` defaults to `USER_ENTERED`, so values are parsed the way typing them into the UI would parse them.

Drive access is read-only by scope: the default scope set requests `drive.readonly`, so no amount of access level will let the server modify a Drive file.

> "Put Ada's birthday, 10 December 1815, and her wedding anniversary on her contact."

`gsuite_contacts_search` finds the contact by a prefix of her name, and `gsuite_contact_get` returns its `etag`. `gsuite_contact_dates_update` then takes that etag with `birthday: "1815-12-10"` and `dates: [{type: "anniversary", date: "1835-07-08"}]`; a date whose year is unknown is written `--12-10`. It changes only the birthday and the anniversary, keeping any other significant dates and every other field, and refuses the write if the contact has changed since it was read, so read it again and retry. `dry_run: true` shows the before and after first, and `date: null` or `birthday: null` removes a date. If she has two anniversaries on the contact, or two birthdays when you set the birthday, the call is refused rather than folding them into one; pass `replace_all: true` only when replacing both is what you mean. `replaced` in the result says how many dates went, and `before` lists every birthday entry the contact held.

## Recovery

If a call fails rather than returning an empty result, [Troubleshooting](troubleshooting.md) covers the common causes. An empty result is usually a query problem — reach for the label caveat above first.

## Forward a message for review

Call `gsuite_email_draft_forward` with a source `messageId` and an explicit `to` list. It creates a new draft, quoting the original headers and plain-text body; HTML-only messages are converted to text. All original attachment bytes are retained, including inline parts as ordinary attachments. HTML layout and CID inline-image placement are not preserved; review the resulting draft in Gmail before sending.

The tool accepts at most 50 attachments and 10 MiB total decoded attachment bytes, and rejects missing, malformed or inconsistent attachment metadata rather than silently dropping content. It writes no temporary files and never sends mail. Existing draft-create/reply behavior is unchanged; no client migration is required.

Forward body selection excludes text files marked as attachments, so a `notes.txt` attachment cannot replace the original message body. Externally stored plain/HTML bodies are fetched and quoted. Body bytes must have consistent size, canonical base64url and valid UTF-8; unsupported encodings, malformed bodies, or nested attachment containers are rejected before a draft is created.
