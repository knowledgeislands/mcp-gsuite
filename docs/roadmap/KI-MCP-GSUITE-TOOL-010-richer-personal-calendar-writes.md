---
id: KI-MCP-GSUITE-TOOL-010
area: TOOL
title: Richer personal calendar writes
kind: deliver
purpose: capability
component: tool-surface
priority: medium
size: m
assignee: run/ferris-calendar
horizon: now
status: awaiting-review
blocks: []
blocked_by: []
baseline_ref: ca44a5f329b98af026ac612d7d7f90451a995432
created_at: 2026-11-28T11:10:30Z
updated_at: 2026-11-30T00:17:00Z
---

## Goal

The owner can create and change personal calendar entries the way Google Calendar itself allows: all-day entries, entries shown as free or busy, and entries with their own reminders, while the server still notifies no one.

## Context

Kris asked on 28 November 2026, through Kinward, for the calendar tools to write what Google Calendar supports but the tools cannot yet. `gsuite_calendar_event_create` and `gsuite_calendar_event_update` take only RFC 3339 timestamps, so an all-day entry cannot be made; they cannot set `transparency` (free or busy) or per-event `reminders`. The Calendar v3 API takes an all-day boundary as `{date}` with an exclusive end date, `transparency` as `transparent` or `opaque`, and `reminders` as `useDefault` plus at most five overrides of method `popup` or `email`, each between 0 and 40320 minutes before.

The request also named a delete tool. `gsuite_calendar_event_delete` already exists with the asked-for guard (meetings refused, `sendUpdates: "none"`, `DESTRUCTIVE_REMOTE`, dry run by default); it is hidden in the owner's daemon because that runs at `MCP_GSUITE_ACCESS_LEVEL=write`.

## Boundary

The draft-only rules stay as they stand: no attendees, no notifications, no calendar response. No recurrence, colour, conference or attachment fields. No change to the delete tool's behaviour or to any client's access level.

## Current state

Calendar writes send only summary, timed start and end, description and location. The meeting guard and `sendUpdates: "none"` are in place on every write.

## Steps

- [x] Accept a bare ISO date for `start` and `end` on create and update as an all-day boundary, validating real dates and RFC 3339 timestamps, refusing a date mixed with a timestamp (on update, against the event's current other boundary), and requiring the end after the start.
- [x] Add `showAs: free | busy`, mapped to `transparency`, on create and update.
- [x] Add `reminders` (`useDefault` and up to five `popup` or `email` overrides within the API's minute range) on create and update, keeping the calendar's default when none are given.
- [x] Return `showAs` and `reminders` from `gsuite_calendar_event_get` so a write can be read back.
- [x] Return `showAs` and `allDay` in every trimmed event, so `gsuite_calendar_events_list` reads free or busy back too.
- [x] Update tool descriptions, README, the everyday-use guide and the CHANGELOG.
- [x] Run the gates and record the review packet.

## Files touched

`src/main/calendar/index.ts` and its tests, `src/tools/calendar/index.ts`, README, `docs/guides/user/everyday-use.md`, CHANGELOG, this record.

## Verify

`bunx tsc --noEmit`, Biome, knip, syncpack, rumdl, the dependency rules, `bun run test:coverage` at 100%, `bun run ki:test:smoke`, `bun run build` and `ki repo audit`. No live Google calls.

## Dependencies / blocks

None.

## Documentation impact

### Decision Records

None: no permission or architecture changes; the draft-only rule is kept.

### Specifications

The tool input and output schemas are the contract and change with the code.

### Guides

README's calendar table and footnotes and the everyday-use guide describe all-day entries, free or busy, and reminders.

### Roadmap

No follow-on record.

## Review

### Delivered

Within the boundary above, on branch `ferris/calendar-allday-reminders` from baseline `ca44a5f329b98af026ac612d7d7f90451a995432`: all-day `start` and `end` as ISO dates with an exclusive end, `showAs` and `reminders` on `gsuite_calendar_event_create` and `gsuite_calendar_event_update`, `showAs` and `reminders` read back by `gsuite_calendar_event_get`, and `showAs` and `allDay` on every trimmed event, so `gsuite_calendar_events_list` and the write responses read them back too. No new tool: `gsuite_calendar_event_delete` already meets the request, so `EXPECTED_TOOLS` is unchanged. Not landed, pushed, released or tagged.

### Change Summary

`src/main/calendar/index.ts` parses each boundary (a real ISO date, or an RFC 3339 timestamp with seconds and an optional offset), refuses a mixed pair and an end not after the start, checks a single updated boundary against the event's current other one, clears the other alternative in a patch (`date: null` or `dateTime: null`), maps `showAs` to `transparency`, and builds `reminders` within the API's limits, sending an empty override list when an update returns to the default. Its shared event projection derives `showAs` from `transparency`, which Google omits for busy, and `allDay` from `start.date`. `src/tools/calendar/index.ts` adds the schemas and descriptions, with both fields on the shared event row; `src/main/calendar/index.test.ts` covers every branch. README's calendar table and footnotes, the everyday-use guide and the CHANGELOG describe the change. One deliberate tightening: a `start` or `end` in neither form is now refused before Google is called.

### Verification

`bunx tsc --noEmit` and `tsc -p tsconfig.build.json` pass; Biome is clean apart from one schema-version notice also on main; knip passes with configuration hints only; syncpack and rumdl are clean; the dependency rules pass in `src/boundaries.test.ts`; 28 files and 778 tests pass at 100% statements, branches, functions and lines; `bun run ki:test:smoke` builds `dist/` and passes on both protocol eras with 52 tools and no sending tool. `ki repo audit` fails only DEPS-1 (dependency freshness) and warns MATURITY-1 and DOC-2, all present on main, plus CLEAN-4 for the unpushed branch. No live Google calls.

### Outstanding concerns

Two API behaviours rest on Google's documented patch semantics rather than a live call: clearing the other boundary with `null` when switching between timed and all-day, and `{useDefault: true, overrides: []}` returning an event to the default reminders. A first live update through the daemon would confirm both.

### Post-change review

The goal is met for personal events, and the draft-only rules are untouched: attendees refused, `sendUpdates: "none"` on every write, meetings refused before any patch. Regression risk is confined to callers passing malformed timestamps, which Google would have rejected anyway. Ready for acceptance once reviewed.

### Mini recap

All-day entries, free or busy, and reminders are writable and readable, verified offline at full coverage. The delete tool already existed and is hidden by the daemon's `write` access level. No learning route is proposed.

## Discussion

### All-day input shape

A bare `YYYY-MM-DD` in `start` or `end` means an all-day boundary and a timestamp means a timed one, so callers keep two fields rather than learning separate date fields. The end date is exclusive, as in the API.

### Delete was already there

The request named a new `gsuite_calendar_event_delete`. It has shipped since the first release with the guard asked for and a dry run by default, annotated `DESTRUCTIVE_REMOTE`, so it registers only at `MCP_GSUITE_ACCESS_LEVEL=destructive`; the owner's daemon runs at `write`, which is why it looked missing. Raising the level also exposes the label, draft and filter deletes, so it is the owner's call.
