---
ki-id: KI-MCP-GSUITE-TOOL-013
ki-area: TOOL
title: Protected list gaps
ki-purpose: corrective
ki-theme: foundations
ki-component: tool-surface
ki-priority: medium
ki-size: m
ki-assignee: work/ki.tools
ki-status: triage
ki-blocks: []
ki-blocked-by: []
ki-baseline-ref: null
ki-created-at: 2026-12-04T09:10:00Z
ki-updated-at: 2026-12-04T09:10:00Z
---

# KI-MCP-GSUITE-TOOL-013: Protected list gaps

## Goal

mcp-gsuite enforces D12's protected labels as declared: a label entry with `subtree = false` protects that label alone, a branch can be protected with named children left open, so `Z_ARCHIVE` itself can be listed, and the filter tools touch only filters D12 manages.

## Context

ki.guilds' Skills-refresh proposals (20), consequence 1, routed PROTECTED-LABELS to ki.tools as "the mail servers enforce D12's protected labels (PROTECTED-LABELS)" ([store `d3c2ad9a`](https://github.com/krisb/ki-cairn-store/blob/d3c2ad9a/work/ki/ki.guilds/20-skills-refresh-proposals.change.md#73-consequences)), handed to Ferris under ki.summit's Regroup for delivery (35), step 3. As raised on 6 to 7 November 2026 (personal.reg.inbox-terra MSG-9c1f7a35): "a declared list of protected mail labels no tool call may change, such as Gmail `Z_ARCHIVE/` and `Z_ARCHIVE/Legal Matters`, in the routing and in mcp-gsuite and mcp-m365; every filter or rule D12 manages carries a `D12` prefix (GD12-SWEEP)".

Most of it has landed. `4560520` (22 November 2026) added the per-account list named by `MCP_GSUITE_PROTECTED_FILE`, labels held by id with `subtree` defaulting to true, checked by every label, message, thread and filter tool, previews included, refusing with no override, and `gsuite_email_protected_list`. Kris took `Z_ARCHIVE/Legal Matters` off the list on 26 November 2026 (chezmoi `6ec49f20`), so the live list holds `Z_ARCHIVE/Techmedix` and `Z_ARCHIVE/Holidays`. Checked at `main` on 4 December 2026, three gaps remain:

1. **The name check ignores `subtree`:** `findHits` in `src/main/protected/index.ts` refuses any new or renamed label beneath an entry even when the entry has `subtree = false`, which is why `Z_ARCHIVE` itself cannot be listed while `Legal Matters` stays open.
2. **No branch with exceptions:** there is no way to protect `Z_ARCHIVE` and its children but one, so mail carrying only `Z_ARCHIVE`, and its other children, are unprotected.
3. **No `D12` rule for filters:** Gmail filters carry no name, so nothing says which filters D12 manages, and `gsuite_email_filter_delete` deletes any filter.

## Boundary

- **In:** the three gaps, with the list's schema note, tool descriptions, the user guide and tests; for gap 3, how a D12 filter is recognised, such as by an action adding a `D12/` label.
- **Out:** the list's contents, which chezmoi keeps in `~/.config/ki/mail-protected/`; Gmail-side routing, which `ki-muninn`'s D12 sweep carries and must read the list itself; mcp-m365's gaps, KI-MCP-M365-TOOL-031; the D12 skill's wording, which the backpack owns.

## Discussion

Captured as triage for Kris to adopt or cancel. It names the `foundations` theme, as this repository's other open record does; planning may move it to a mail Project if one is opened.
