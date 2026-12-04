interface GaxiosShape {
  message?: string
  status?: number
  code?: string | number
  response?: {
    status?: number
    data?: { error?: { message?: string; code?: number } }
  }
}

// Appended to error messages when Google returns 401, or 403 for a missing
// scope, so callers see the remedy in-line rather than a bare HTTP code.
// `gsuite_auth_start` is a write tool and is not registered at the default read
// level, so the hint carries the operator's access-level step rather than
// naming a tool the caller may lack.
export const AUTH_HINT =
  'Re-authenticate with the `gsuite_auth_start` tool. It is a write-level tool: if your client does not list it, ' +
  "set MCP_GSUITE_ACCESS_LEVEL=write in the client's configuration for this server, restart the client, " +
  'run the tool, then set the level back to read if you prefer; the token stays valid.'

// Google answers 403 with one of these messages when the token lacks a scope a
// tool needs, as after the default scope set grows; signing in again
// re-consents. "Insufficient Permission" is Gmail's older wording.
const MISSING_SCOPE = /insufficient authentication scopes|insufficient permission/i

const withAuthHint = (status: number | undefined, msg: string): string =>
  status === 401 || (status === 403 && MISSING_SCOPE.test(msg)) ? `${msg} — ${AUTH_HINT}` : msg

export const errMessage = (error: unknown): string => {
  if (error && typeof error === 'object') {
    const e = error as GaxiosShape
    const status =
      e.response?.status ??
      e.status ??
      (typeof e.code === 'string' && /^\d+$/.test(e.code) ? Number(e.code) : undefined)
    const apiMsg = e.response?.data?.error?.message
    if (status && apiMsg) return withAuthHint(status, `HTTP ${status}: ${apiMsg}`)
    if (status && e.message) return withAuthHint(status, `HTTP ${status}: ${e.message}`)
    if (apiMsg) return apiMsg
  }
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return String(error)
}

const G = 'https://www.googleapis.com/auth/'

/** The scope a tool needs, as `GSUITE_DEFAULT_SCOPES` names it, and broader scopes that also serve. */
export interface ToolScope {
  scope: string
  broader: readonly string[]
}

// Matched by tool-name prefix, first match winning, so the filter tools are
// found before the rest of `gsuite_email_`.
const TOOL_SCOPES: readonly (ToolScope & { prefix: string })[] = [
  { prefix: 'gsuite_contact', scope: `${G}contacts`, broader: [] },
  { prefix: 'gsuite_email_filter', scope: `${G}gmail.settings.basic`, broader: [] },
  { prefix: 'gsuite_email_', scope: `${G}gmail.modify`, broader: ['https://mail.google.com/'] },
  { prefix: 'gsuite_calendar_', scope: `${G}calendar`, broader: [] },
  { prefix: 'gsuite_drive_', scope: `${G}drive.readonly`, broader: [`${G}drive`] },
  { prefix: 'gsuite_sheet_', scope: `${G}spreadsheets`, broader: [] }
]

/** The scope a tool needs; none for the server-level `gsuite_about` and `gsuite_auth_*` tools. */
export const scopeForTool = (toolName: string): ToolScope | undefined => {
  const match = TOOL_SCOPES.find((t) => toolName.startsWith(t.prefix))
  return match && { scope: match.scope, broader: match.broader }
}

const scopeHint = (scope: string): string =>
  `MCP_GSUITE_SCOPES is set and leaves out ${scope}, which this tool needs, so signing in again alone will not help. ` +
  "Add the scope to MCP_GSUITE_SCOPES in the client's configuration for this server, and to the consent screen's " +
  'Data Access tab if it is not declared there, restart the client, then re-authenticate with the `gsuite_auth_start` ' +
  'tool. It is a write-level tool: if your client does not list it, set MCP_GSUITE_ACCESS_LEVEL=write first.'

type ToolCallback = (...callbackArgs: unknown[]) => unknown | Promise<unknown>

interface TextResult {
  isError?: boolean
  content?: { type: string; text?: string }[]
}

/**
 * Rewrite a missing-scope 403's sign-in hint when the configured scopes leave
 * out the scope the tool needs: Google's scopes always include it, so it can
 * only be missing because `MCP_GSUITE_SCOPES` narrowed them, and signing in
 * again would ask for the same scopes. Every other result passes unchanged.
 */
export const withScopeAdvice =
  (toolName: string, scopes: readonly string[], callback: ToolCallback): ToolCallback =>
  async (...callbackArgs: unknown[]) => {
    const result = await callback(...callbackArgs)
    const needed = scopeForTool(toolName)
    if (!needed || [needed.scope, ...needed.broader].some((s) => scopes.includes(s))) return result
    if (typeof result !== 'object' || result === null || (result as TextResult).isError !== true) return result
    const content = (result as TextResult).content ?? []
    const text = content[0]?.text
    const suffix = ` — ${AUTH_HINT}`
    if (typeof text !== 'string' || !text.includes('HTTP 403: ') || !text.endsWith(suffix)) return result
    const advised = `${text.slice(0, -suffix.length)} — ${scopeHint(needed.scope)}`
    return { ...result, content: [{ ...content[0], text: advised }, ...content.slice(1)] }
  }
