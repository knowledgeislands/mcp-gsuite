import type { McpServer } from '@modelcontextprotocol/server'
import { describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import type { Config } from '../../config/index.js'
import { makeAccessGatedRegister } from '../../utils/access-level.js'
import { READ_ONLY_REMOTE, WRITE_IDEMPOTENT_REMOTE, WRITE_REMOTE } from '../../utils/annotations.js'
import { registerContactTools } from './index.js'

const cfg = { auth: {} } as unknown as Config

const registered = () => {
  const registerTool = vi.fn()
  registerContactTools({ registerTool } as unknown as McpServer, cfg)
  return registerTool.mock.calls as [string, { annotations: object; inputSchema: z.ZodType }][]
}

const schemaOf = (name: string) => registered().find(([n]) => n === name)?.[1].inputSchema as z.ZodType

describe('registerContactTools', () => {
  it('registers the contact tools with the right names and annotations', () => {
    expect(registered().map(([name, config]) => [name, config.annotations])).toEqual([
      ['gsuite_contact_create', WRITE_REMOTE],
      ['gsuite_contact_dates_update', WRITE_IDEMPOTENT_REMOTE],
      ['gsuite_contact_get', READ_ONLY_REMOTE],
      ['gsuite_contacts_list', READ_ONLY_REMOTE],
      ['gsuite_contacts_search', READ_ONLY_REMOTE]
    ])
  })

  it('keeps the writes out of the default read access level', () => {
    const names: string[] = []
    const server = { registerTool: (name: string) => names.push(name) } as unknown as McpServer
    server.registerTool = makeAccessGatedRegister(server, 'read', {
      mode: 'off',
      path: '/nonexistent/audit.jsonl',
      maxBytes: 1,
      keep: 1
    })
    registerContactTools(server, cfg)
    expect(names).toEqual(['gsuite_contact_get', 'gsuite_contacts_list', 'gsuite_contacts_search'])
  })

  it('requires the etag on a date update and accepts only the two date forms', () => {
    const schema = schemaOf('gsuite_contact_dates_update')
    const base = { resourceName: 'people/c111', etag: '%EgUBAgMEBy4aBAECBQci==' }
    expect(schema.safeParse({ resourceName: 'people/c111', birthday: '1815-12-10' }).success).toBe(false)
    expect(schema.safeParse({ ...base, birthday: '1815-12-10' }).success).toBe(true)
    expect(schema.safeParse({ ...base, birthday: '--12-10' }).success).toBe(true)
    expect(schema.safeParse({ ...base, birthday: null }).success).toBe(true)
    expect(schema.safeParse({ ...base, birthday: '10/12/1815' }).success).toBe(false)
    expect(schema.safeParse({ ...base, dates: [{ type: 'anniversary', date: null }] }).success).toBe(true)
    expect(schema.safeParse({ ...base, names: [{ givenName: 'X' }] }).success).toBe(false)
  })

  it('accepts only contact resource names', () => {
    const schema = schemaOf('gsuite_contact_get')
    expect(schema.safeParse({ resourceName: 'people/c111' }).success).toBe(true)
    expect(schema.safeParse({ resourceName: 'people/../me' }).success).toBe(false)
    expect(schema.safeParse({ resourceName: 'contactGroups/x' }).success).toBe(false)
  })
})
