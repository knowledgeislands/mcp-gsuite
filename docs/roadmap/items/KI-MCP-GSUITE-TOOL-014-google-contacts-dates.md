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
ki-status: awaiting-review
ki-blocks: []
ki-blocked-by: []
ki-baseline-ref: 0610f4409b49622ed2fe3ff6a8815552b3ae6dd2
ki-created-at: 2026-12-04T17:58:20Z
ki-updated-at: 2026-12-04T18:07:24Z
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

## Review

### Delivered

Within the boundary above, from baseline `0610f4409b49622ed2fe3ff6a8815552b3ae6dd2`, delivered on `main` in `ae4f7b2`: `gsuite_contacts_list`, `gsuite_contacts_search` and `gsuite_contact_get` at `read`; `gsuite_contact_dates_update` and `gsuite_contact_create` at `write`; `peopleService()`; `https://www.googleapis.com/auth/contacts` in `GSUITE_DEFAULT_SCOPES`; and the `gsuite_auth_start` hint on a missing-scope 403. `EXPECTED_TOOLS` grows from 52 to 57. Not included, as bounded: deleting or merging contacts, other contact fields on update, contact groups, the generated mcporter client, the move of Lupin's dates, and a release.

### Change Summary

`src/main/contacts/` reads the contact source alone, so the etag a caller sees is the one the update checks, and trims each contact to its resource name, etag, names, emails, phones, birthday and significant dates, written `YYYY-MM-DD` or `--MM-DD`. Search sends Google's empty-query warm-up first. The date update validates every date and type before any call, reads the contact, refuses a differing etag with a message naming `gsuite_contact_get`, refuses a person with no contact source, and sends `updateContact` only `birthdays` and `events` in `updatePersonFields`, with the read's contact source and its etag so Google refuses a write that races the read. It keeps every significant date of a type not named, matching types case-insensitively, and `dry_run: true` returns `before` and `after` without writing. `src/tools/contacts/` registers the five tools alphabetically with strict schemas: contact resource names, etags, and the two date forms. `src/utils/errors.ts` appends `AUTH_HINT` to Google's "insufficient authentication scopes" 403. README, AGENTS.md (a new invariant 11 for contact writes), `.env.example`, the CHANGELOG under Unreleased and the configuration, Google Cloud setup, everyday-use, troubleshooting and local-development guides describe the change. No Decision Record: the scope addition is the owner's request, and the write follows the existing write tier.

### Verification

Tests were written first and seen failing. In the worktree under `mise exec --` on 4 December 2026: `bunx biome check .` clean apart from the existing schema-version notice; `bunx tsc -p tsconfig.json --noEmit` clean; knip passes with configuration hints only; `syncpack lint` and `rumdl check .` clean; `bun run test:coverage` 30 files and 844 tests passed at 100% statements, branches, functions and lines, including the dependency rules; `bun run ki:test:smoke` built and passed on both protocol eras with 57 tools and no sending tool. `ki repo audit --repo .` fails only DEPS-1, knip 6.46.1 to 6.47.0 beyond the 14-day window, which this change did not touch and `main` carries equally; its warnings are the existing DOC-2, HOOK-4, HOOK-7 and ROAD-1, and ITEM-8 for a record held by a run rather than a package, as KI-MCP-GSUITE-TOOL-011 was. No live Google calls.

### Outstanding concerns

The People API behaviour is proven only against stubs: that the contact-source read and the update's source etag behave as Google documents is unverified until the first real call. The running server and the auth server still serve 0.11.0 and were not restarted; the tools need a release or rebuild, the People API enabled in the OAuth client's Cloud project, the `contacts` scope declared on its Data Access tab, and a fresh `gsuite_auth_start`, until which the contacts tools return 403. chezmoi needs no change: the `kb-mcp-gsuite` entry sets no `MCP_GSUITE_SCOPES` and already runs at `write`. The generated client in `src/generated/` is emitted from the running server and lacks the new tools until regenerated after deployment. `gsuite_contact_create` does not check for duplicates. The DEPS-1 knip bump is open on `main`.

### Post-change review

The goal is met at the tool boundary: a bot can find a person, read their dates with the etag, and set a birthday and an anniversary on the contact without touching any other field or date, and a contact changed elsewhere is refused rather than overwritten. Regression risk is low: existing tools are unchanged apart from the wider 403 hint, and the only behaviour change for current users is the scope set, which leaves existing tools working on an old token.

### Mini recap

Google Contacts reads and etag-guarded date writes are in place, awaiting release and re-consent. No learning route is proposed.

## Discussion

Captured, adopted and pulled in one step on Kris's request of 4 December 2026. It names the `foundations` theme, as the repository's other open records do; no ki-principal Project fits better.
