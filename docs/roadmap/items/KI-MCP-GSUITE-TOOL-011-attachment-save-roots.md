---
ki-id: KI-MCP-GSUITE-TOOL-011
ki-area: TOOL
title: Attachment save roots
ki-kind: deliver
ki-purpose: capability
ki-component: tool-surface
ki-priority: high
ki-size: s
ki-assignee: run/ferris-attachment-roots
ki-status: done
ki-blocks: []
ki-blocked-by: []
ki-baseline-ref: ea73f3c03becac4fa5e571480906dd27c13507e9
ki-created-at: 2026-11-30T10:55:00Z
ki-updated-at: 2026-12-03T09:27:52Z
---

# KI-MCP-GSUITE-TOOL-011: Attachment save roots

## Goal

`gsuite_email_attachment_save` writes into a directory the caller names, such as a folder in a sources store, as long as it lies inside a root the operator has configured, and it never falls back to `~/Downloads`.

## Context

On 30 November 2026 Kris ruled that `~/Downloads` is never a bot's output location. `gsuite_email_attachment_save` confines its `outputPath` to `MCP_GSUITE_DOWNLOAD_PATH`, which defaults to `~/Downloads` and which the owner's `kb-mcp-gsuite` entry does not set, so every save lands there. Kinward (fam.summit) asked for the tool to take a target directory, in the same 0.11.0 change as KI-MCP-GSUITE-TOOL-010. The sibling `mcp-m365` already bounds its attachment writes with a `PATH`-style `MCP_M365_ATTACHMENT_ROOTS` list.

## Boundary

Only `gsuite_email_attachment_save` changes. `gsuite_email_message_raw` and the draft attachment reads stay confined to `MCP_GSUITE_DOWNLOAD_PATH`. No change to the overwrite rule, the inline cap on `gsuite_email_attachment_get` or any access level.

## Pull

### Approach

Add `MCP_GSUITE_SAVE_ROOTS`, a list separated by the OS path delimiter with `~` expanded, to the configuration. Add an optional `directory` argument, resolve it and `outputPath` inside a configured root, following symlinks, refusing `..` segments, escapes and missing roots, and creating only missing subdirectories inside a root. Default to the first configured root and refuse every save, with a clear error, when no root is configured. Return the root and the directory relative to it, and record both in the audit log. Update the tool description, README, the configuration, everyday-use and troubleshooting guides, `.env.example`, AGENTS.md's security invariant and the CHANGELOG.

### Acceptance

The repository's full gate passes at 100% coverage, with tests for allowed roots, refusals, the default and an unconfigured setup. No live Google calls.

### Dependencies

None. Ships with KI-MCP-GSUITE-TOOL-010 in 0.11.0.

### Open questions

None.

### Repositories

mcp-gsuite.

### Package

None: delivered by the Ferris background run `run/ferris-attachment-roots`, outside a work package. The ledger's `ki-work` is `ki.sop.tools`.

## Review

### Delivered

Within the boundary above, now on `main`: `MCP_GSUITE_SAVE_ROOTS`, the optional `directory` argument on `gsuite_email_attachment_save`, the first root as the default, refusal of every save when no root is configured, and `saveRoot` and `directory` in the result and the audit log. `EXPECTED_TOOLS` is unchanged. The branch, `ferris/calendar-allday-reminders`, was rebased onto `main` on 3 December 2026, so the baseline is the rebased capture commit `ea73f3c03becac4fa5e571480906dd27c13507e9`; the original baseline was `ef75bb7a7d47fe6f3cca216fa030ea3e682cb400`. It landed on `main` in `545a061`, is tagged `v0.11.0`, and is served on `sol` through mcporter, with the save roots applied by chezmoi `23ed2524`.

### Change Summary

`src/config/index.ts` parses the roots, separated by `path.delimiter`, `~` expanded, resolved and de-duplicated in order. `resolveSaveTarget()` in `src/utils/paths.ts` refuses an empty root list and any `..` segment, resolves `directory` and `outputPath` (relative inputs against the first root), and requires the target to lie inside one root lexically, by the root's configured or real form, and after `realpath` of its deepest existing ancestor; with a `directory`, `outputPath` must also stay inside it, and the file must not be the directory itself. A missing root is refused, never created. `saveAttachment` checks before calling Gmail, creates only missing subdirectories, re-checks the created directory with `assertSaveDirectoryWithinRoot()` and writes with `wx`. `src/utils/audit-log.ts` copies `saveRoot` and `directory` from a successful result into the event's `target`. The server logs the roots at startup. README, AGENTS.md's invariant 4, the CHANGELOG, `.env.example` and the configuration, everyday-use and troubleshooting guides describe the change. No Decision Record: the ruling is the owner's, and the change narrows an existing write boundary rather than adding a permission.

### Verification

After the rebase onto `main` and the 0.11.0 preparation, under `mise exec --` on 3 December 2026: `bunx biome check .` clean apart from one info notice; `bunx tsc -p tsconfig.json --noEmit` clean; knip passes with configuration hints only; `syncpack lint` and `rumdl check` clean; `bun run test:coverage` 28 files and 804 tests passed at 100% statements, branches, functions and lines, including the dependency rules; `bun run build` passed; `bun run ki:test:smoke` passed on both protocol eras with 52 tools and no sending tool. `ki repo audit` was not run in this session. No live Google calls.

Before the rebase: `bunx tsc --noEmit` and `tsc -p tsconfig.build.json` passed; Biome was clean apart from the schema-version notice also on main; knip passed with configuration hints only; rumdl was clean; 804 tests passed at 100% statements, branches, functions and lines, including the dependency rules; `bun run ki:test:smoke` passed on both protocol eras with 52 tools and no sending tool; `bun run build` passed. No live Google calls.

### Outstanding concerns

The change is breaking for any configuration without `MCP_GSUITE_SAVE_ROOTS`: the owner's `kb-mcp-gsuite` entry needed the variable before 0.11.0 was deployed, or every save would be refused, and chezmoi `23ed2524` now sets it. A refusal names the configured roots, which are absolute paths, because the caller needs them to choose a directory. `gsuite_email_message_raw` still defaults to `~/Downloads` through `MCP_GSUITE_DOWNLOAD_PATH`, and draft attachments can be read only from there, so a file saved into a save root cannot be attached to a draft; KI-MCP-GSUITE-TOOL-012 carries that. `ki-project` is absent.

### Post-change review

The goal is met: no save lands in `~/Downloads` unless an operator lists it as a root. The existing protections hold: containment now covers every root, `wx` still refuses to overwrite, and the audit log records the target. Regression risk is the deliberate refusal when no root is configured, and `..` segments that previously resolved inside the root.

### Mini recap

Attachment saves go into configured roots, chosen per call, and are refused without one. No learning route is proposed.

## Done

Accepted 3 December 2026 by Kris on the review packet above.

## Discussion

### No roots configured

Requiring a root, rather than falling back to `~/Downloads`, follows the owner's ruling and is the only reading that keeps Downloads out by default. It breaks no shipped default other than the one the ruling removes; the cost is one environment line in each server entry that saves attachments.

### Separate from MCP_GSUITE_DOWNLOAD_PATH

The save roots are a new variable rather than a widened `MCP_GSUITE_DOWNLOAD_PATH`, matching `MCP_M365_ATTACHMENT_ROOTS` in `mcp-m365`, so that saving attacker-supplied bytes does not widen what draft attachments may read, and the other way round.

### Acceptance

SIGNOFF-QUICK a, sign-off bundle 1, Kris's voice room, 09:24 GMT.
