---
ki-id: KI-MCP-GSUITE-TOOL-012
ki-area: TOOL
title: Retire the Downloads default
ki-purpose: corrective
ki-theme: foundations
ki-component: tool-surface
ki-priority: high
ki-size: m
ki-assignee: owner
ki-status: cancelled
ki-resolution: rejected
ki-blocks: []
ki-blocked-by: []
ki-baseline-ref: null
ki-created-at: 2026-11-30T11:04:12Z
ki-updated-at: 2026-12-27T20:00:08Z
---

# KI-MCP-GSUITE-TOOL-012: Retire the Downloads default

## Goal

No tool reads from or writes to `~/Downloads` unless an operator lists it as a root. `gsuite_email_message_raw` writes into the configured save roots, a file saved with `gsuite_email_attachment_save` can be attached to a draft, and the `~/Downloads` default of `MCP_GSUITE_DOWNLOAD_PATH` is gone.

## Context

On 30 November 2026 Kris ruled that `~/Downloads` is never a bot's output location. KI-MCP-GSUITE-TOOL-011 moved `gsuite_email_attachment_save` onto `MCP_GSUITE_SAVE_ROOTS`, with no fallback, but kept the rest of the file surface on `MCP_GSUITE_DOWNLOAD_PATH` by its boundary, and its review names the gap as an outstanding concern. Two uses remain, on branch `ferris/calendar-allday-reminders` at `20ec530`:

- **`gsuite_email_message_raw` writes there by default.** `loadConfig()` sets `downloadPath` to `~/Downloads` when the variable is unset ([src/config/index.ts](../../../src/config/index.ts) lines 257-259, documented at lines 88-94). `getRawMessage()` creates that directory if it is missing and confines `outputPath` to it through `assertOutputPathWithinDownloadRoot()` ([src/main/messages/index.ts](../../../src/main/messages/index.ts) lines 108-112; the guard is [src/utils/paths.ts](../../../src/utils/paths.ts) line 54). The tool description and `outputPath` schema say so ([src/tools/messages/index.ts](../../../src/tools/messages/index.ts) lines 187 and 196), as does the generated client ([src/generated/types.d.ts](../../../src/generated/types.d.ts) lines 101-104, [src/generated/client.ts](../../../src/generated/client.ts) lines 104-107).
- **Draft attachments can be read only from there.** `readAttachments()` creates the same directory and confines every attachment path to it ([src/main/drafts/index.ts](../../../src/main/drafts/index.ts) lines 87-111), and `composeDraft()` passes it `cfg.downloadPath` (line 122), for `gsuite_email_draft_create` and `gsuite_email_draft_update`. A file `attachment_save` wrote into a save root therefore cannot be attached to a draft unless the operator also points `MCP_GSUITE_DOWNLOAD_PATH` at it. The draft tool descriptions say only that attachments are file paths on the server host ([src/tools/drafts/index.ts](../../../src/tools/drafts/index.ts) line 103), so the caller is not told the root.

AGENTS.md security invariant 4 (line 57) states the split, and the configuration guide ([docs/guides/user/configuration.md](../../guides/user/configuration.md) line 34), the everyday-use guide ([docs/guides/user/everyday-use.md](../../guides/user/everyday-use.md) line 56) and [.env.example](../../../.env.example) line 46 document the `~/Downloads` default.

The sibling `mcp-m365` bounds its only disk write, the routing engine's `save-attachments:` action, with `MCP_M365_ATTACHMENT_ROOTS`, kept separate from the engine's own note roots "so neither widens the other" (its AGENTS.md invariant 10). Its drafts read no local files, so it has no read-side precedent; the lesson it offers is that each file scope is declared on its own and none is implied by another.

## Boundary

The proposal, to shape later:

1. Move `gsuite_email_message_raw` onto `MCP_GSUITE_SAVE_ROOTS` through `resolveSaveTarget()`, with the same optional `directory`, refusals, `wx` write and audit `target` as `attachment_save`.
2. Let draft attachments read from the save roots, so a saved attachment round-trips into a draft, while keeping the read scope and the write scope deliberate rather than accidental.
3. Retire `MCP_GSUITE_DOWNLOAD_PATH` and its `~/Downloads` default, so an unconfigured server refuses a raw save and a draft with file attachments rather than falling back.

Not included: any change to `gsuite_email_attachment_save` beyond sharing its resolver, to the inline cap on `gsuite_email_attachment_get`, to the overwrite rule, or to any access level. Drafts without file attachments, and `gsuite_email_draft_forward`, which takes its attachments from Gmail rather than disk, are unaffected.

## Cancelled

Cancelled on 27 December 2026 with Kris's agreement, in the Knowledge Islands roadmap cut: the download path is to be set in the MCP binding rather than by retiring the server's default. It leaves one outstanding change outside this repository: the Gmail server still writes raw messages and reads draft attachments under `~/Downloads` by default, because the chezmoi MCP binding sets `MCP_GSUITE_SAVE_ROOTS` but not `MCP_GSUITE_DOWNLOAD_PATH`. One line in that binding, in the chezmoi source repository, fixes it, and applying it needs Kris's word.

## Discussion

### Read and write scopes

KI-MCP-GSUITE-TOOL-011 kept the save roots separate from `MCP_GSUITE_DOWNLOAD_PATH` precisely so that saving attacker-supplied bytes does not widen what draft attachments may read, and the other way round. Letting drafts read from the save roots reverses half of that, so the shaping must decide how. Two readings:

- **Drafts read from the save roots.** Simplest, and the round trip works with one variable. The cost is that every save root, such as a sources store, becomes readable as a draft attachment. The server is draft-only, so a read still ends in a draft the owner reviews before sending, but the exfiltration concern in invariant 4 is about which host files can leave at all.
- **A separate, explicit read list**, such as an attachment-read-roots variable, with no default and no inheritance from the save roots, in the spirit of `MCP_M365_ATTACHMENT_ROOTS`. The operator lists a save root there too when the round trip is wanted. One more line of configuration, but each scope is a deliberate choice.

The owner's ruling and the proposal favour the save roots for the round trip; whether it comes through the same list or a deliberately mirrored one is the decision to record when this is adopted.

### Breaking change and sequencing

Retiring the default breaks any configuration relying on `~/Downloads` for raw saves or draft attachments, as KI-MCP-GSUITE-TOOL-011 already does for attachment saves; the owner's `kb-mcp-gsuite` entry sets neither variable. Shipping it in the same release as KI-MCP-GSUITE-TOOL-011 would mean one configuration change rather than two. It builds on `resolveSaveTarget()` and `MCP_GSUITE_SAVE_ROOTS`, which exist on this branch but not yet on `main`, so it cannot land before KI-MCP-GSUITE-TOOL-011 does; that is a sequencing fact, not a lifecycle wait, so `blocked_by` stays empty.

A side effect worth removing on the way: both `getRawMessage()` and `readAttachments()` create `~/Downloads` when it is missing, whereas the save path never creates a root.
