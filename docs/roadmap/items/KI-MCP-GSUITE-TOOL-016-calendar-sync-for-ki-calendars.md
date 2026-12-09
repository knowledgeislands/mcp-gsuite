---
ki-id: KI-MCP-GSUITE-TOOL-016
ki-area: TOOL
title: Google calendar sync for ki-calendars
ki-project: mcp-gsuite
ki-kind: deliver
ki-purpose: capability
ki-priority: low
ki-size: m
ki-assignee: work/ki.tools
ki-status: triage
ki-blocks: []
ki-blocked-by: []
ki-baseline-ref: null
ki-created-at: 2026-12-09T23:10:00Z
ki-updated-at: 2026-12-09T23:10:00Z
---

# KI-MCP-GSUITE-TOOL-016: Google calendar sync for ki-calendars

## Goal

A knowledge base's declared Google calendar sources reach its `ki-calendars` set through mcp-gsuite, as plain data the site's own vendored Stoa checks and shows.

## Context

Moved here from ki.tools change 17 (Timelines' rollout), step 3, when that change closed on 9 December 2026. Kris confirmed Google first, through mcp-gsuite, on 3 December 2026 (OVERNIGHT-CONFIRM a). The skill `ki-calendars` is signed off (KI-HARNESS-GOV-243).

## Boundary

- **In:** reading the calendars a knowledge base declares and writing them as `StoaCalendarSet` data; read scopes only.
- **Out:** publishing private calendars, which waits for a later `ki-calendars` version; each site's own checks; anything written back to Google.

## Discussion

Release trigger: the first knowledge base adopts `ki-calendars`. No date stands in for it. The only knowledge base with real forward dates, tn-principal, adopts after its legal feed check (tn.apex change 93, CAL-FEEDS), so this stays in triage until then.
