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
status: ready
blocks: []
blocked_by: []
baseline_ref: null
created_at: 2026-11-28T11:10:30Z
updated_at: 2026-11-28T11:10:30Z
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

- [ ] Accept a bare ISO date for `start` and `end` on create and update as an all-day boundary, validating real dates and RFC 3339 timestamps, refusing a date mixed with a timestamp (on update, against the event's current other boundary), and requiring the end after the start.
- [ ] Add `showAs: free | busy`, mapped to `transparency`, on create and update.
- [ ] Add `reminders` (`useDefault` and up to five `popup` or `email` overrides within the API's minute range) on create and update, keeping the calendar's default when none are given.
- [ ] Return `showAs` and `reminders` from `gsuite_calendar_event_get` so a write can be read back.
- [ ] Update tool descriptions, README, the everyday-use guide and the CHANGELOG.
- [ ] Run the gates and record the review packet.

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

## Discussion

### All-day input shape

A bare `YYYY-MM-DD` in `start` or `end` means an all-day boundary and a timestamp means a timed one, so callers keep two fields rather than learning separate date fields. The end date is exclusive, as in the API.
