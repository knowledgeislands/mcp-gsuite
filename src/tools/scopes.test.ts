/**
 * Every Google-facing tool names the scope it needs, so a missing-scope 403
 * under a narrowed `MCP_GSUITE_SCOPES` can say which scope to add. Registration
 * only: no handler runs.
 */
import type { McpServer } from '@modelcontextprotocol/server'
import { describe, expect, it, vi } from 'vitest'
import { type Config, GSUITE_DEFAULT_SCOPES } from '../config/index.js'

vi.mock('../main/google-client/index.js', () => ({
  gmailService: vi.fn(),
  calendarService: vi.fn(),
  driveService: vi.fn(),
  sheetsService: vi.fn(),
  peopleService: vi.fn()
}))
vi.mock('../main/auth/index.js', () => ({ redactedTokenSummary: vi.fn(), resetAuthClient: vi.fn() }))

const tools = await import('./index.js')
const { scopeForTool } = await import('../utils/errors.js')

const cfg = { auth: {}, defaultSearchResults: 20 } as unknown as Config

describe('the scope each tool needs', () => {
  it('is one of the default scopes for every tool but the server-level ones', () => {
    const names: string[] = []
    const server = { registerTool: (name: string) => names.push(name) } as unknown as McpServer
    for (const register of Object.values(tools)) register(server, cfg)

    expect(names.length).toBeGreaterThan(50)
    for (const name of names) {
      const needed = scopeForTool(name)
      if (name === 'gsuite_about' || name.startsWith('gsuite_auth_')) expect(needed).toBeUndefined()
      else expect(GSUITE_DEFAULT_SCOPES, name).toContain(needed?.scope)
    }
  })
})
