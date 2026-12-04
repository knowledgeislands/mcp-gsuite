import { describe, expect, it } from 'vitest'
import { AUTH_HINT, errMessage, scopeForTool, withScopeAdvice } from './errors.js'
import { errorResult } from './results.js'

describe('errMessage', () => {
  it('returns "<value>" for primitive non-error inputs', () => {
    expect(errMessage('boom')).toBe('boom')
    expect(errMessage(42 as unknown)).toBe('42')
    expect(errMessage(null)).toBe('null')
    expect(errMessage(undefined)).toBe('undefined')
  })

  it('returns Error.message for plain Error instances', () => {
    expect(errMessage(new Error('disk full'))).toBe('disk full')
  })

  describe('GaxiosError shapes', () => {
    it('combines HTTP status (from response.status) with Google API message', () => {
      const err = {
        message: 'Request failed',
        response: { status: 404, data: { error: { message: 'Requested entity was not found.', code: 404 } } }
      }
      expect(errMessage(err)).toBe('HTTP 404: Requested entity was not found.')
    })

    it('falls back to top-level status when response.status is absent', () => {
      const err = { message: 'rate limited', status: 429, response: { data: { error: { message: 'Quota exceeded' } } } }
      expect(errMessage(err)).toBe('HTTP 429: Quota exceeded')
    })

    it('parses numeric string code as HTTP status', () => {
      const err = {
        code: '403',
        message: 'Forbidden',
        response: { data: { error: { message: 'The caller does not have permission' } } }
      }
      expect(errMessage(err)).toBe('HTTP 403: The caller does not have permission')
    })

    it('uses the top-level message when the Google API message is absent but status is known', () => {
      const err = { message: 'Network connection lost', response: { status: 503 } }
      expect(errMessage(err)).toBe('HTTP 503: Network connection lost')
    })

    it('returns only the Google API message when no status is available', () => {
      const err = { response: { data: { error: { message: 'Invalid grant' } } } }
      expect(errMessage(err)).toBe('Invalid grant')
    })

    it('returns the Error.message when neither status nor API message is present', () => {
      // This is a generic Error with no Gaxios-shaped fields.
      expect(errMessage(new Error('plain old error'))).toBe('plain old error')
    })

    it('does not treat a non-numeric string code as an HTTP status', () => {
      const err = { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:80' }
      // Non-numeric code should never get parsed as an HTTP status.
      expect(errMessage(err)).not.toMatch(/^HTTP /)
    })

    it('appends the `gsuite_auth_start` hint on HTTP 401 with an API message', () => {
      const err = { response: { status: 401, data: { error: { message: 'Invalid Credentials' } } } }
      expect(errMessage(err)).toBe(`HTTP 401: Invalid Credentials — ${AUTH_HINT}`)
    })

    it('appends the `gsuite_auth_start` hint on HTTP 401 with only a top-level message', () => {
      const err = { message: 'token expired', response: { status: 401 } }
      expect(errMessage(err)).toBe(`HTTP 401: token expired — ${AUTH_HINT}`)
    })

    it('gives recovery steps reachable from the default read access level', () => {
      // gsuite_auth_start is a write tool, so the hint must carry the operator's
      // access-level change and restart rather than only naming the tool.
      expect(AUTH_HINT).toContain('`gsuite_auth_start`')
      expect(AUTH_HINT).toContain('MCP_GSUITE_ACCESS_LEVEL=write')
      expect(AUTH_HINT).toMatch(/restart the client/)
      expect(AUTH_HINT).toMatch(/back to read/)
      expect(AUTH_HINT).not.toMatch(/oauth-tokens|token_path|TOKEN_PATH/i)
    })

    it('appends the hint on the HTTP 403 a token missing a scope returns, so a new scope is re-consented', () => {
      const err = {
        response: { status: 403, data: { error: { message: 'Request had insufficient authentication scopes.' } } }
      }
      expect(errMessage(err)).toBe(`HTTP 403: Request had insufficient authentication scopes. — ${AUTH_HINT}`)
    })

    it("appends the hint on Gmail's older 403 message for a missing scope", () => {
      const err = { response: { status: 403, data: { error: { message: 'Insufficient Permission' } } } }
      expect(errMessage(err)).toBe(`HTTP 403: Insufficient Permission — ${AUTH_HINT}`)
    })

    it('does not append the auth hint on other statuses or another 403', () => {
      const forbidden = {
        response: { status: 403, data: { error: { message: 'The caller does not have permission' } } }
      }
      expect(errMessage(forbidden)).toBe('HTTP 403: The caller does not have permission')
      const missing = { response: { status: 404, data: { error: { message: 'Insufficient Permission' } } } }
      expect(errMessage(missing)).toBe('HTTP 404: Insufficient Permission')
    })
  })

  it('falls back to String(value) for other shapes', () => {
    expect(errMessage({ foo: 'bar' })).toMatch(/object/i)
  })
})

describe('scopeForTool', () => {
  const G = 'https://www.googleapis.com/auth/'

  it.each([
    ['gsuite_contact_dates_update', `${G}contacts`],
    ['gsuite_contacts_list', `${G}contacts`],
    ['gsuite_email_filter_create', `${G}gmail.settings.basic`],
    ['gsuite_email_filters_list', `${G}gmail.settings.basic`],
    ['gsuite_email_messages_search', `${G}gmail.modify`],
    ['gsuite_calendar_events_list', `${G}calendar`],
    ['gsuite_drive_files_list', `${G}drive.readonly`],
    ['gsuite_sheet_values_get', `${G}spreadsheets`]
  ])('names the scope %s needs', (tool, scope) => {
    expect(scopeForTool(tool)?.scope).toBe(scope)
  })

  it('names no scope for the server-level tools', () => {
    expect(scopeForTool('gsuite_about')).toBeUndefined()
    expect(scopeForTool('gsuite_auth_status')).toBeUndefined()
  })
})

describe('withScopeAdvice', () => {
  const G = 'https://www.googleapis.com/auth/'
  const missingScope = (message = 'Request had insufficient authentication scopes.') =>
    errorResult('listing contacts', { response: { status: 403, data: { error: { message } } } })
  const call = (tool: string, scopes: readonly string[], result: unknown) =>
    withScopeAdvice(tool, scopes, async () => result)({ any: 'args' })

  it('says MCP_GSUITE_SCOPES leaves out the scope, instead of only signing in again', async () => {
    const r = (await call('gsuite_contacts_list', [`${G}gmail.modify`], missingScope())) as {
      content: { text: string }[]
    }
    const text = r.content[0].text
    expect(text).toMatch(/^Error listing contacts: HTTP 403: Request had insufficient authentication scopes\. — /)
    expect(text).toContain(`MCP_GSUITE_SCOPES is set and leaves out ${G}contacts, which this tool needs`)
    expect(text).toMatch(/signing in again alone will not help/)
    expect(text).toContain('`gsuite_auth_start`')
    expect(text).toContain('MCP_GSUITE_ACCESS_LEVEL=write')
    expect(text).not.toContain(AUTH_HINT)
    expect(r).toMatchObject({ resultType: 'complete', isError: true })
  })

  it("advises on Gmail's older message too", async () => {
    const r = (await call('gsuite_email_labels_list', [`${G}calendar`], missingScope('Insufficient Permission'))) as {
      content: { text: string }[]
    }
    expect(r.content[0].text).toContain(`leaves out ${G}gmail.modify`)
  })

  it('keeps the sign-in hint when the configured scopes include the needed one or a broader one', async () => {
    const original = missingScope()
    expect(await call('gsuite_contacts_list', [`${G}contacts`], original)).toBe(original)
    expect(await call('gsuite_email_labels_list', ['https://mail.google.com/'], original)).toBe(original)
    expect(await call('gsuite_drive_files_list', [`${G}drive`], original)).toBe(original)
  })

  it('leaves every other result alone', async () => {
    const ok = { content: [{ type: 'text', text: 'ok' }] }
    const unauthorised = {
      isError: true,
      content: [{ type: 'text', text: `Error x: ${errMessage({ response: { status: 401 }, message: 'expired' })}` }]
    }
    const notFound = { isError: true, content: [{ type: 'text', text: 'Error x: HTTP 404: Not found' }] }
    const noText = { isError: true, content: [{ type: 'image', data: '' }] }
    for (const result of [ok, unauthorised, notFound, noText, { isError: true }, null, 'text']) {
      expect(await call('gsuite_contacts_list', [], result)).toBe(result)
    }
    const original = missingScope()
    expect(await call('gsuite_about', [], original)).toBe(original)
  })

  it('applies through the access gate when it is given the configured scopes', async () => {
    const { makeAccessGatedRegister } = await import('./access-level.js')
    const handlers: ((args: unknown) => Promise<unknown>)[] = []
    const stub = { registerTool: (_n: string, _c: unknown, h: (args: unknown) => Promise<unknown>) => handlers.push(h) }
    const audit = { mode: 'off', path: '/nonexistent/audit.jsonl', maxBytes: 1, keep: 1 } as const
    const annotations = { annotations: { readOnlyHint: true } }
    makeAccessGatedRegister(stub as never, 'read', audit, [`${G}gmail.modify`])(
      'gsuite_contacts_list',
      annotations,
      async () => missingScope()
    )
    makeAccessGatedRegister(stub as never, 'read', audit)('gsuite_contacts_list', annotations, async () =>
      missingScope()
    )
    const [advised, plain] = (await Promise.all(handlers.map((h) => h({})))) as { content: { text: string }[] }[]
    expect(advised.content[0].text).toContain('MCP_GSUITE_SCOPES is set')
    expect(plain.content[0].text).toContain(AUTH_HINT)
  })
})
