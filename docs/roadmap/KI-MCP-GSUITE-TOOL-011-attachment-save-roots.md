---
id: KI-MCP-GSUITE-TOOL-011
area: TOOL
title: Attachment saves into configured roots, never Downloads by default
kind: deliver
purpose: capability
component: tool-surface
priority: high
size: s
assignee: run/ferris-attachment-roots
horizon: now
status: ready
blocks: []
blocked_by: []
baseline_ref: null
created_at: 2026-11-30T10:55:00Z
updated_at: 2026-11-30T10:55:00Z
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

- [ ] Add `MCP_GSUITE_SAVE_ROOTS`, a list separated by the OS path delimiter with `~` expanded, to the configuration.
- [ ] Add an optional `directory` argument; resolve it and `outputPath` inside a configured root, following symlinks, refusing `..` segments, escapes and missing roots, and creating only missing subdirectories inside a root.
- [ ] Default to the first configured root and refuse every save, with a clear error, when no root is configured.
- [ ] Return the root and the directory relative to it, and record both in the audit log.
- [ ] Update the tool description, README, the configuration, everyday-use and troubleshooting guides, `.env.example`, AGENTS.md's security invariant and the CHANGELOG.
- [ ] Test allowed roots, refusals, the default and an unconfigured setup at 100% coverage, and run the gates.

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
