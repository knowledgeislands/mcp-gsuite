---
ki-id: KI-MCP-GSUITE-TOOL-014
ki-area: TOOL
title: Google Contacts dates
ki-kind: deliver
ki-purpose: capability
ki-theme: foundations
ki-component: tool-surface
ki-priority: high
ki-size: m
ki-assignee: run/ferris-gsuite-contacts
ki-horizon: now
ki-status: in-progress
ki-blocks: []
ki-blocked-by: []
ki-baseline-ref: 0610f4409b49622ed2fe3ff6a8815552b3ae6dd2
ki-created-at: 2026-12-04T17:58:20Z
ki-updated-at: 2026-12-04T17:58:20Z
---

# KI-MCP-GSUITE-TOOL-014: Google Contacts dates

## Goal

mcp-gsuite reads Google Contacts and keeps each person's birthday and significant dates, such as an anniversary, on their contact, so a bot can move a household's dates onto the people they belong to without touching anything else on the contact.

## Context

Birthdays and anniversaries now live on each person in Google Contacts, under personal.summit's DATES-HOME a, and Lupin has 13 dates waiting to move. Kris asked on 4 December 2026, through Loreward, for mcp-gsuite to support Google Contacts. The server has no People API client and its default scopes do not include contacts.

## Boundary

- **In:** read tools to list and search contacts and get one contact; a write tool that sets or clears a contact's birthday and its significant dates by type, with an anniversary as the `anniversary` significant date; a write tool to create a contact; the People API client seam; the `https://www.googleapis.com/auth/contacts` scope in `GSUITE_DEFAULT_SCOPES`; the README, guides, AGENTS.md, `.env.example` and the CHANGELOG.
- **Out:** deleting or merging contacts; any other contact field, such as names, emails or phones, beyond what a new contact is created with; contact groups and other contacts; the generated mcporter client, which is emitted from the running server; the move of Lupin's dates itself; a release.

## Pull

### Approach

Add `peopleService()` to the Google client seam. In `src/main/contacts/`, list connections, search with the People API's warm-up then query, and get one person, each trimmed to the resource name, etag, names, emails, phones, birthday and significant dates. The date update takes the contact's etag, reads the contact, refuses when the etag differs, then patches only `birthdays` and `events` with `updateContact`, carrying the read's source etag so Google refuses a write that races it; it keeps every significant date of a type it was not given, and a dry run returns the change without writing. Register the tools under a `contacts` group with read and write presets, add the scope, and extend the 401 hint to the 403 a token missing a scope returns.

### Acceptance

The full gate passes at 100% coverage, with tests written first for each handler, the stale-etag refusal, untouched fields and dates, and the registration; the smoke test lists the new tools on both protocol eras. No live Google calls.

### Dependencies

None.

### Open questions

None.

### Repositories

mcp-gsuite.

### Package

None: delivered by the Ferris background run `run/ferris-gsuite-contacts`, outside a work package, as KI-MCP-GSUITE-TOOL-011 was. The ledger's `ki-work` is `ki.sop.tools`.

## Discussion

Captured, adopted and pulled in one step on Kris's request of 4 December 2026. It names the `foundations` theme, as the repository's other open records do; no ki-principal Project fits better.
