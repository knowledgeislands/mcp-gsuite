---
ki-id: KI-MCP-GSUITE-TOOL-015
ki-area: TOOL
title: Stale token cache
ki-purpose: corrective
ki-theme: foundations
ki-component: tool-surface
ki-priority: medium
ki-size: s
ki-assignee: work/ki.tools
ki-status: cancelled
ki-resolution: rejected
ki-blocks: []
ki-blocked-by: []
ki-baseline-ref: null
ki-created-at: 2026-12-06T00:00:00Z
ki-updated-at: 2026-12-27T20:00:08Z
---

# KI-MCP-GSUITE-TOOL-015: Stale token cache

## Goal

A running mcp-gsuite server uses a token saved by a later sign-in without a restart, and never writes an older token back over a newer one.

## Context

During the live Contacts rollout (KI-MCP-GSUITE-TOOL-014) on 6 December 2026, Kris signed in with the new `contacts` scope. The token file already held that scope, yet `gsuite_contacts_list` still returned 403 for insufficient scopes until the mcporter daemon was restarted, after which `pageSize=1` worked.

Root cause, in `src/main/auth/index.ts`: `getAuthClient()` returns a module-level `cachedClient` and reads the token file only when that cache is empty. The sign-in runs in the separate auth server process (`src/auth-server/index.ts`, `mcp-gsuite-auth`), whose `saveTokensFromAuthFlow()` writes the file and clears `cachedClient` in its own process only. The MCP server process never learns of the new file and keeps the old credentials until it restarts.

A second hazard follows from the same code: the `tokens` refresh handler persists `{ ...tokens, ...refreshed }`, where `tokens` is the value read when the client was first built. A refresh in the stale server would therefore write the old `scope` back over the newer token file.

## Boundary

- **In:** `getAuthClient()` re-reading the token file when its modification time or contents change, and on a 403 insufficient-scope response once, before the sign-in hint is returned; the refresh handler merging into the file's current contents, not the start-up copy; tests for each; the troubleshooting guide's note that a restart is needed after sign-in.
- **Out:** the scope set itself, the sign-in flow, and any change to the token file's format or location.

## Evidence

- The cache and the one-process reset are at `getAuthClient`, `resetAuthClient` and `saveTokensFromAuthFlow` in `src/main/auth/index.ts`; `saveTokensFromAuthFlow` has one caller, in the auth server.
- Live on 6 December 2026: 403 before the daemon restart with the scope already in the token file, success after it.

## Cancelled

Cancelled on 27 December 2026 with Kris's agreement, in the Knowledge Islands roadmap cut: the stale cache is rare, and restarting the server after signing in clears it. It leaves no outstanding change.

## Discussion

Captured as triage for Kris to adopt or cancel. Fix direction: compare the token file's mtime on each `getAuthClient()` call and rebuild the client when it changed, and merge refreshes into the current file. A retry on 403 insufficient scope is a fallback if mtime checks prove unreliable on the rig.
