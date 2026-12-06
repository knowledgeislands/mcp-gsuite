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
ki-assignee: work/ki.tools
ki-status: done
ki-blocks: []
ki-blocked-by: []
ki-baseline-ref: 0610f4409b49622ed2fe3ff6a8815552b3ae6dd2
ki-created-at: 2026-12-04T17:58:20Z
ki-updated-at: 2026-12-06T04:49:01Z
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

- The full gate passes at 100% coverage, with tests written first for each handler, the stale-etag refusal, untouched fields and dates, and the registration; the smoke test lists the new tools on both protocol eras.
- Delivery itself makes no Google call: the gate runs offline against stubs, and Google is reached only after Kris re-consents, through the two checks below.
- After Kris re-consents, the read-only contacts probe, `bun run self:test:integration:readonly`, passes against Google with `contactEtagChecked` true.
- After Kris re-consents, one `gsuite_contact_dates_update` write to a test contact is made and checked by hand against a read before and after it, confirming that only the named dates changed and that every other field and date on the contact is intact.

### Dependencies

None.

### Open questions

None.

### Repositories

mcp-gsuite.

### Package

Pulled into `ki.tools`, step 9 of its Tool gates (13) change.

## Review

### Delivered

Within the boundary above, from baseline `0610f4409b49622ed2fe3ff6a8815552b3ae6dd2`, delivered on `main` in `ae4f7b2`: `gsuite_contacts_list`, `gsuite_contacts_search` and `gsuite_contact_get` at `read`; `gsuite_contact_dates_update` and `gsuite_contact_create` at `write`; `peopleService()`; `https://www.googleapis.com/auth/contacts` in `GSUITE_DEFAULT_SCOPES`; and the `gsuite_auth_start` hint on a missing-scope 403. `EXPECTED_TOOLS` grows from 52 to 57. Not included, as bounded: deleting or merging contacts, other contact fields on update, contact groups, the generated mcporter client, the move of Lupin's dates, and a release.

### Change Summary

`src/main/contacts/` reads the contact source alone, so the etag a caller sees is the one the update checks, and trims each contact to its resource name, etag, names, emails, phones, birthday and significant dates, written `YYYY-MM-DD` or `--MM-DD`. Search sends Google's empty-query warm-up first. The date update validates every date and type before any call, reads the contact, refuses a differing etag with a message naming `gsuite_contact_get`, refuses a person with no contact source, and sends `updateContact` only `birthdays` and `events` in `updatePersonFields`, with the read's contact source and its etag so Google refuses a write that races the read. It keeps every significant date of a type not named, matching types case-insensitively, and `dry_run: true` returns `before` and `after` without writing. `src/tools/contacts/` registers the five tools alphabetically with strict schemas: contact resource names, etags, and the two date forms. `src/utils/errors.ts` appends `AUTH_HINT` to Google's "insufficient authentication scopes" 403. README, AGENTS.md (a new invariant 11 for contact writes), `.env.example`, the CHANGELOG under Unreleased and the configuration, Google Cloud setup, everyday-use, troubleshooting and local-development guides describe the change. No Decision Record: the scope addition is the owner's request, and the write follows the existing write tier.

### Verification

Tests were written first and seen failing. In the worktree under `mise exec --` on 4 December 2026: `bunx biome check .` clean apart from the existing schema-version notice; `bunx tsc -p tsconfig.json --noEmit` clean; knip passes with configuration hints only; `syncpack lint` and `rumdl check .` clean; `bun run test:coverage` 30 files and 844 tests passed at 100% statements, branches, functions and lines, including the dependency rules; `bun run ki:test:smoke` built and passed on both protocol eras with 57 tools and no sending tool. `ki repo audit --repo .` fails only DEPS-1, knip 6.46.1 to 6.47.0 beyond the 14-day window, which this change did not touch and `main` carries equally; its warnings are the existing DOC-2, HOOK-4, HOOK-7 and ROAD-1, and ITEM-8 for a record held by a run rather than a package, as KI-MCP-GSUITE-TOOL-011 was. No live Google calls.

### Outstanding concerns

The People API behaviour is proven only against stubs: that the contact-source read and the update's source etag behave as Google documents is unverified until the first real call. The gated read-only probe now checks the list-then-get etag, but it has not been run against Google: that needs a designated account and run authority. The running server and the auth server still serve 0.11.0 and were not restarted; the tools need a release or rebuild, the People API enabled in the OAuth client's Cloud project, the `contacts` scope declared on its Data Access tab, and a fresh `gsuite_auth_start`, until which the contacts tools return 403. chezmoi needs no change: the `kb-mcp-gsuite` entry sets no `MCP_GSUITE_SCOPES` and already runs at `write`. The generated client in `src/generated/` is emitted from the running server and lacks the new tools until regenerated after deployment. `gsuite_contact_create` does not check for duplicates and has no `dry_run`, which the independent review raised and this record leaves open. The older draft tools still log recipients (`to`, `cc`, `bcc`) in the audit log as given, a separate gap from the contact redaction below. The date update stays at the idempotent write tier, as the review's write-classification finding was left as it is.

### Post-change review

The goal is met at the tool boundary: a bot can find a person, read their dates with the etag, and set a birthday and an anniversary on the contact without touching any other field or date, and a contact changed elsewhere is refused rather than overwritten. Regression risk is low: existing tools are unchanged apart from the wider 403 hint, and the only behaviour change for current users is the scope set, which leaves existing tools working on an old token.

#### Independent review

An independent review on 4 December 2026 came back accept with fixes. Each finding taken was fixed test-first on `main`; the record stays awaiting review.

- Predefined types, fixed: `anniversary` and `other` are written in Google's lower case whatever the caller's casing, so neither becomes a custom label; a custom label keeps its casing.
- Several dates of one type, fixed: when a named type matches more than one existing date, the update, its dry run included, refuses with an error naming the count unless the caller passes `replace_all: true`, and every result carries `replaced`, the number of existing significant dates replaced or removed. The tool description, README, guide and AGENTS.md invariant 11 say so.
- A kept date with no date value, fixed by keeping it: every date of a type not named is sent back exactly as Google returned it, with its `formattedType` and metadata and without an added `date` key. Leaving such entries out was not safe, because `updateContact` replaces the whole `events` field and would delete them; sending back what was read is the People API's own read-modify-write pattern.
- Personal data in the audit log, fixed: `givenName`, `familyName`, `emails`, `phones`, `birthday` and `dates` have every string redacted to `[redacted NB]`, keeping the arguments' shape, ids such as `resourceName` and `etag`, flags, and the `null` that clears a date, as the MCP standard's §4.5 asks. The older draft tools also log recipients, a separate gap left unchanged here.
- Tests prove the mocks, fixed as far as offline allows: the gated read-only probe lists one contact, reads it alone with the same fields and contact source, and fails with a new `etag` category when the etags differ, reporting `contacts` and `contactEtagChecked`. It was not run against Google.
- The 403 hint, fixed: Gmail's older "Insufficient Permission" now counts as a missing scope; when the configured scopes leave out the scope the tool needs, which only `MCP_GSUITE_SCOPES` can cause, the access gate replaces the sign-in hint with one naming the scope to add. `scopeForTool()` maps each tool to its scope by prefix, and a test fails if a tool has none.
- Descriptions, fixed: the read tools say dates and birthdays can be partial or free text, and `gsuite_contacts_list` says `pageSize` and `sortOrder` must be repeated with `pageToken`.
- Left, as directed: the missing duplicate check and `dry_run` on create (finding 5), which stays an outstanding concern, and the date update's write classification (finding 9).
- Also: DEPS-1 is closed by moving knip to 6.47.0 in its own commit.
- Gate after the fixes, under `mise exec --` in the worktree: `vitest run --coverage`, 31 files and 877 tests, 100% statements, branches, functions and lines; `biome check .` clean apart from the existing schema-version notice; `tsc --noEmit` clean; knip passes with configuration hints only; `syncpack lint` and `syncpack format --check` clean; `rumdl check .` clean; `bun run ki:test:smoke` passed on both protocol eras with 57 tools and no sending tool; `ki repo audit --repo .` FAIL=0, its warnings the existing DOC-2, HOOK-4, HOOK-7 and ROAD-1, and CLEAN-4 for the worktree branch before it landed. No live Google calls.

#### Blind review

A blind review on 4 December 2026 found that a birthday update replaced every birthday entry on the contact with no `replace_all` check, and that its `before` showed only the first entry, so a second birthday would be lost without a record. Fixed test-first on `main` after the 0.12.0 release preparation and recorded under the dated 0.12.0 CHANGELOG entry: when `birthday` is given and the contact holds more than one birthday, the update, its dry run included, refuses with an error naming the count unless the caller passes `replace_all: true`, exactly as a date type does; `replaced` counts the birthday entries replaced or removed; and `before` and `after` carry every birthday entry in `birthdays` beside the first in `birthday`. The tool description, README, everyday-use guide, AGENTS.md invariant 11 and the CHANGELOG say so. The acceptance criteria were also restated: the offline gate is a property of delivery rather than a goal, and the read-only contacts probe and one hand-checked write to a test contact after re-consent are criteria.

Gate after the fix: `vitest run --coverage`, 31 files and 881 tests, 100% statements, branches, functions and lines; `biome check .` clean apart from the existing schema-version notice; `bun run ki:test:smoke` passed on both protocol eras with 57 tools and no sending tool; `ki repo audit --repo .` FAIL=0, its warnings the existing DOC-2, HOOK-4, HOOK-7 and ROAD-1. No live Google calls.

Live acceptance on 6 December 2026, after the delivery gate above: the read-only contacts probe passed against Google, Kris checked the test contact by hand, and v0.12.0 is live in mcporter. These are the two post-re-consent criteria in Acceptance.

### Mini recap

Google Contacts reads and etag-guarded date writes are in place, awaiting release and re-consent. No learning route is proposed.

## Done

Accepted 6 December 2026 by Kris (CONTACTS-ACCEPT a) on the review packet above: the probe passed, he checked the test contact, and v0.12.0 is live in mcporter. The stale-client defect found during the rollout is KI-MCP-GSUITE-TOOL-015, which stays open and does not depend on this record.

## Discussion

Captured, adopted and pulled in one step on Kris's request of 4 December 2026. It names the `foundations` theme, as the repository's other open records do; no ki-principal Project fits better.
