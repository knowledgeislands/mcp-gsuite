---
id: KI-MCP-GSUITE-TOOL-011
area: TOOL
title: Attachment save roots
kind: deliver
purpose: capability
component: tool-surface
priority: high
size: s
assignee: run/ferris-attachment-roots
horizon: now
status: awaiting-review
blocks: []
blocked_by: []
baseline_ref: ef75bb7a7d47fe6f3cca216fa030ea3e682cb400
created_at: 2026-11-30T10:55:00Z
updated_at: 2026-11-30T11:05:00Z
---

## Goal

`gsuite_email_attachment_save` writes into a directory the caller names, such as an agent's scratchpad or a sources-store path, as long as it lies inside a root the operator has configured, and it never falls back to `~/Downloads`.

## Context

On 30 November 2026 Kris ruled that `~/Downloads` is never a bot's output location. `gsuite_email_attachment_save` confines its `outputPath` to `MCP_GSUITE_DOWNLOAD_PATH`, which defaults to `~/Downloads` and which the owner's `kb-mcp-gsuite` entry does not set, so every save lands there. Kinward (fam.summit) asked for the tool to take a target directory, in the same 0.11.0 change as KI-MCP-GSUITE-TOOL-010. The sibling `mcp-m365` already bounds its attachment writes with a `PATH`-style `MCP_M365_ATTACHMENT_ROOTS` list.

## Boundary

Only `gsuite_email_attachment_save` changes. `gsuite_email_message_raw` and the draft attachment reads stay confined to `MCP_GSUITE_DOWNLOAD_PATH`. No change to the overwrite rule, the inline cap on `gsuite_email_attachment_get` or any access level.

## Current state

`saveAttachment` creates `cfg.downloadPath` if missing, resolves `outputPath` against it (absolute inputs taken as-is), checks lexical and real-path containment, creates parent directories, and writes with the `wx` flag so an existing file is an error. There is no filename sanitising beyond that containment and no size cap on a save. The audit log records the arguments only.

## Steps

- [x] Add `MCP_GSUITE_SAVE_ROOTS`, a list separated by the OS path delimiter with `~` expanded, to the configuration.
- [x] Add an optional `directory` argument; resolve it and `outputPath` inside a configured root, following symlinks, refusing `..` segments, escapes and missing roots, and creating only missing subdirectories inside a root.
- [x] Default to the first configured root and refuse every save, with a clear error, when no root is configured.
- [x] Return the root and the directory relative to it, and record both in the audit log.
- [x] Update the tool description, README, the configuration, everyday-use and troubleshooting guides, `.env.example`, AGENTS.md's security invariant and the CHANGELOG.
- [x] Test allowed roots, refusals, the default and an unconfigured setup at 100% coverage, and run the gates.

## Files touched

`src/config/index.ts`, `src/utils/paths.ts`, `src/utils/audit-log.ts`, `src/main/attachments/index.ts`, `src/tools/attachments/index.ts`, `src/mcp-server/index.ts`, `src/main/integration-readonly/index.ts` and their tests; README, AGENTS.md, CHANGELOG, `.env.example`, the user guides and this record.

## Verify

`bunx tsc --noEmit` and the strict build, Biome, knip, rumdl, `bun run test:coverage` at 100%, `bun run ki:test:smoke` and `bun run build`. No live Google calls.

## Dependencies / blocks

None. Ships with KI-MCP-GSUITE-TOOL-010 in 0.11.0.

## Documentation impact

### Decision Records

None: the ruling is the owner's, and the change narrows an existing write boundary rather than adding a permission.

### Specifications

The tool input and output schemas are the contract and change with the code.

### Guides

README, the configuration guide, the everyday-use guide and troubleshooting describe `MCP_GSUITE_SAVE_ROOTS` and `directory`.

### Roadmap

No follow-on record.

## Review

### Delivered

Within the boundary above, on branch `ferris/calendar-allday-reminders` from baseline `ef75bb7a7d47fe6f3cca216fa030ea3e682cb400`: `MCP_GSUITE_SAVE_ROOTS`, the optional `directory` argument on `gsuite_email_attachment_save`, the first root as the default, refusal of every save when no root is configured, and `saveRoot` and `directory` in the result and the audit log. `EXPECTED_TOOLS` is unchanged. Not landed, pushed, released or tagged.

### Change Summary

`src/config/index.ts` parses the roots, separated by `path.delimiter`, `~` expanded, resolved and de-duplicated in order. `resolveSaveTarget()` in `src/utils/paths.ts` refuses an empty root list and any `..` segment, resolves `directory` and `outputPath` (relative inputs against the first root), and requires the target to lie inside one root lexically, by the root's configured or real form, and after `realpath` of its deepest existing ancestor; with a `directory`, `outputPath` must also stay inside it, and the file must not be the directory itself. A missing root is refused, never created. `saveAttachment` checks before calling Gmail, creates only missing subdirectories, re-checks the created directory with `assertSaveDirectoryWithinRoot()` and writes with `wx`. `src/utils/audit-log.ts` copies `saveRoot` and `directory` from a successful result into the event's `target`. The server logs the roots at startup. README, AGENTS.md's invariant 4, the CHANGELOG, `.env.example` and the configuration, everyday-use and troubleshooting guides describe the change.

### Verification

`bunx tsc --noEmit` and `tsc -p tsconfig.build.json` pass; Biome is clean apart from the schema-version notice also on main; knip passes with configuration hints only; rumdl is clean; 28 files and 804 tests pass at 100% statements, branches, functions and lines, including the dependency rules; `bun run ki:test:smoke` builds `dist/` and passes on both protocol eras with 52 tools and no sending tool; `bun run build` passes. `ki repo audit` fails only DEPS-1 and warns MATURITY-1, DOC-2 and CLEAN-4, as for KI-MCP-GSUITE-TOOL-010. No live Google calls.

### Outstanding concerns

The change is breaking for any configuration without `MCP_GSUITE_SAVE_ROOTS`: the owner's `kb-mcp-gsuite` entry sets none, so it needs the variable before 0.11.0 is deployed, or every save is refused. A refusal names the configured roots, which are absolute paths, because the caller needs them to choose a directory. `gsuite_email_message_raw` still defaults to `~/Downloads` through `MCP_GSUITE_DOWNLOAD_PATH`, and draft attachments can be read only from there, so a file saved into a save root cannot be attached to a draft.

### Post-change review

The goal is met: no save lands in `~/Downloads` unless an operator lists it as a root. The existing protections hold: containment now covers every root, `wx` still refuses to overwrite, and the audit log records the target. Regression risk is the deliberate refusal when no root is configured, and `..` segments that previously resolved inside the root.

### Mini recap

Attachment saves go into configured roots, chosen per call, and are refused without one. No learning route is proposed.

## Discussion

### No roots configured

Requiring a root, rather than falling back to `~/Downloads`, follows the owner's ruling and is the only reading that keeps Downloads out by default. It breaks no shipped default other than the one the ruling removes; the cost is one environment line in each server entry that saves attachments.

### Separate from MCP_GSUITE_DOWNLOAD_PATH

The save roots are a new variable rather than a widened `MCP_GSUITE_DOWNLOAD_PATH`, matching `MCP_M365_ATTACHMENT_ROOTS` in `mcp-m365`, so that saving attacker-supplied bytes does not widen what draft attachments may read, and the other way round.
