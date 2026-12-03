---
ki-id: KI-MCP-GSUITE-TOOL-010
ki-area: TOOL
title: Richer personal calendar writes
ki-kind: deliver
ki-purpose: capability
ki-component: tool-surface
ki-priority: medium
ki-size: m
ki-assignee: run/ferris-calendar
ki-status: done
ki-blocks: []
ki-blocked-by: []
ki-baseline-ref: e87bd875b8fe5b28c4e8b6971d080de730f774cd
ki-created-at: 2026-11-28T11:10:30Z
ki-updated-at: 2026-12-03T09:30:55Z
---

# KI-MCP-GSUITE-TOOL-010: Richer personal calendar writes

## Goal

The owner can create and change personal calendar entries the way Google Calendar itself allows: all-day entries, entries shown as free or busy, and entries with their own reminders, while the server still notifies no one.

## Context

Kris asked on 28 November 2026, through Kinward, for the calendar tools to write what Google Calendar supports but the tools cannot yet. `gsuite_calendar_event_create` and `gsuite_calendar_event_update` take only RFC 3339 timestamps, so an all-day entry cannot be made; they cannot set `transparency` (free or busy) or per-event `reminders`. The Calendar v3 API takes an all-day boundary as `{date}` with an exclusive end date, `transparency` as `transparent` or `opaque`, and `reminders` as `useDefault` plus at most five overrides of method `popup` or `email`, each between 0 and 40320 minutes before.

The request also named a delete tool. `gsuite_calendar_event_delete` already exists with the asked-for guard (meetings refused, `sendUpdates: "none"`, `DESTRUCTIVE_REMOTE`, dry run by default); it is hidden in the owner's daemon because that runs at `MCP_GSUITE_ACCESS_LEVEL=write`.

## Boundary

The draft-only rules stay as they stand: no attendees, no notifications, no calendar response. No recurrence, colour, conference or attachment fields. No change to the delete tool's behaviour or to any client's access level.

## Pull

### Approach

Accept a bare ISO date for `start` and `end` on create and update as an all-day boundary, validating real dates and RFC 3339 timestamps, refusing a date mixed with a timestamp (on update, against the event's current other boundary) and requiring the end after the start. Add `showAs: free | busy`, mapped to `transparency`, and `reminders` (`useDefault` and up to five `popup` or `email` overrides within the API's minute range) on create and update, keeping the calendar's default when none are given. Return `showAs` and `reminders` from `gsuite_calendar_event_get`, and `showAs` and `allDay` in every trimmed event, so a write can be read back. Update the tool descriptions, README, the everyday-use guide and the CHANGELOG.

### Acceptance

The repository's full gate passes at 100% coverage, and tests prove all-day, free or busy and reminder writes reach Google in the API's shapes, with `sendUpdates: "none"` and the meeting guard unchanged. No live Google calls.

### Dependencies

None.

### Open questions

None.

### Repositories

mcp-gsuite.

### Package

None: delivered by the Ferris background run `run/ferris-calendar`, outside a work package. The ledger's `ki-work` is `ki.sop.tools`.

## Review

### Delivered

Within the boundary above, now on `main`: all-day `start` and `end` as ISO dates with an exclusive end, `showAs` and `reminders` on `gsuite_calendar_event_create` and `gsuite_calendar_event_update`, `showAs` and `reminders` read back by `gsuite_calendar_event_get`, and `showAs` and `allDay` on every trimmed event, so `gsuite_calendar_events_list` and the write responses read them back too. No new tool: `gsuite_calendar_event_delete` already meets the request, so `EXPECTED_TOOLS` is unchanged. The branch, `ferris/calendar-allday-reminders`, was rebased onto `main` on 3 December 2026, so the baseline is the rebased capture commit `e87bd875b8fe5b28c4e8b6971d080de730f774cd`; the original baseline was `ca44a5f329b98af026ac612d7d7f90451a995432`. It landed on `main` in `eb20482` and `ff0b94a`, is tagged `v0.11.0`, and is served on `sol` through mcporter.

### Change Summary

`src/main/calendar/index.ts` parses each boundary (a real ISO date, or an RFC 3339 timestamp with seconds and an optional offset), refuses a mixed pair and an end not after the start, checks a single updated boundary against the event's current other one, clears the other alternative in a patch (`date: null` or `dateTime: null`), maps `showAs` to `transparency`, and builds `reminders` within the API's limits, sending an empty override list when an update returns to the default. Its shared event projection derives `showAs` from `transparency`, which Google omits for busy, and `allDay` from `start.date`. `src/tools/calendar/index.ts` adds the schemas and descriptions, with both fields on the shared event row; `src/main/calendar/index.test.ts` covers every branch. README's calendar table and footnotes, the everyday-use guide and the CHANGELOG describe the change. One deliberate tightening: a `start` or `end` in neither form is now refused before Google is called. No Decision Record: no permission or architecture changes, and the draft-only rule is kept.

### Verification

After the rebase onto `main` and the 0.11.0 preparation, under `mise exec --` on 3 December 2026: `bunx biome check .` clean apart from one info notice; `bunx tsc -p tsconfig.json --noEmit` clean; knip passes with configuration hints only; `syncpack lint` and `rumdl check` clean; `bun run test:coverage` 28 files and 804 tests passed at 100% statements, branches, functions and lines, including the dependency rules; `bun run build` passed; `bun run ki:test:smoke` passed on both protocol eras with 52 tools and no sending tool. `ki repo audit` was not run in this session. No live Google calls.

Before the rebase: `bunx tsc --noEmit` and `tsc -p tsconfig.build.json` passed; Biome was clean apart from one schema-version notice also on main; knip passed with configuration hints only; syncpack and rumdl were clean; the dependency rules passed in `src/boundaries.test.ts`; 778 tests passed at 100% statements, branches, functions and lines; `bun run ki:test:smoke` passed on both protocol eras with 52 tools and no sending tool. No live Google calls.

### Outstanding concerns

Two API behaviours rest on Google's documented patch semantics rather than a live call: clearing the other boundary with `null` when switching between timed and all-day, and `{useDefault: true, overrides: []}` returning an event to the default reminders. A first live update through the daemon would confirm both. `ki-project` is absent.

### Post-change review

The goal is met for personal events, and the draft-only rules are untouched: attendees refused, `sendUpdates: "none"` on every write, meetings refused before any patch. Regression risk is confined to callers passing malformed timestamps, which Google would have rejected anyway. Ready for acceptance once reviewed.

### Mini recap

All-day entries, free or busy, and reminders are writable and readable, verified offline at full coverage. The delete tool already existed and is hidden by the daemon's `write` access level. No learning route is proposed.

## Done

Accepted 3 December 2026 by Kris on the review packet above.

## Discussion

### All-day input shape

A bare `YYYY-MM-DD` in `start` or `end` means an all-day boundary and a timestamp means a timed one, so callers keep two fields rather than learning separate date fields. The end date is exclusive, as in the API.

### Delete was already there

The request named a new `gsuite_calendar_event_delete`. It has shipped since the first release with the guard asked for and a dry run by default, annotated `DESTRUCTIVE_REMOTE`, so it registers only at `MCP_GSUITE_ACCESS_LEVEL=destructive`; the owner's daemon runs at `write`, which is why it looked missing. Raising the level also exposes the label, draft and filter deletes, so it is the owner's call.

### Delete and the Bin

GSUITE-CAL-DELETE a, settled on 3 December 2026, would move `gsuite_calendar_event_delete` to a write preset if Google's documentation confirmed that an event deleted through the API goes to Google Calendar's Bin for about 30 days. It does not confirm it. The [Calendar Help page on deleting an event](https://support.google.com/calendar/answer/37113?hl=en-GB) gives the Bin and its 30 days for events deleted in Calendar itself, and says nothing about the API. The [`events.delete` reference](https://developers.google.com/workspace/calendar/api/v3/reference/events/delete) says only "Deletes an event", and the [Events resource](https://developers.google.com/workspace/calendar/api/v3/reference/events) says a cancelled event on the organiser's calendar keeps its details "so that they can be restored (undeleted)" but "will eventually disappear", with no Bin and no period. The delete therefore stays `DESTRUCTIVE_REMOTE`, and no record was captured for the move.

### Acceptance

SIGNOFF-GSUITE-010 a, Kris's voice room, 09:27 GMT.
