/** Explicitly gated read-only verification; never prints provider data or errors. */
import fs from 'node:fs'
import path from 'node:path'
import { type Config, GSUITE_DEFAULT_SCOPES } from '../../config/index.js'
import { resetAuthClient } from '../auth/index.js'
import { listEvents } from '../calendar/index.js'
import { getContact, listContacts } from '../contacts/index.js'
import { listFiles } from '../drive-client/index.js'
import { getAuthorizedClient, gmailService } from '../google-client/index.js'
import { listLabels } from '../labels/index.js'

interface ReadResult {
  isError?: boolean
  structuredContent?: Record<string, unknown>
}

export interface ReadOnlyProbe {
  profile(): Promise<string | null | undefined>
  labels(): Promise<ReadResult>
  calendar(): Promise<ReadResult>
  drive(): Promise<ReadResult>
  contacts(): Promise<ReadResult>
  contact(resourceName: string): Promise<ReadResult>
}

export type IntegrationOutcome =
  | {
      ok: true
      identityVerified: true
      labels: number
      calendarEvents: number
      driveFiles: number
      contacts: number
      contactEtagChecked: boolean
    }
  | { ok: false; reason: 'disabled' | 'configuration' | 'credentials' | 'identity' | 'provider' | 'etag' }

/** Reuse production auth, Google SDK and read handlers rather than a second client. */
export const createReadOnlyProbe = (cfg: Config): ReadOnlyProbe => {
  // Load/validate only the dedicated credentials before the first provider call.
  getAuthorizedClient(cfg.auth)
  return {
    profile: async () =>
      (await gmailService(cfg.auth).users.getProfile({ userId: 'me', fields: 'emailAddress' })).data.emailAddress,
    labels: () => listLabels(cfg),
    calendar: () => listEvents(cfg, { calendarId: 'primary', maxResults: 5 }),
    drive: () => listFiles(cfg, { folderId: 'root', pageSize: 5 }),
    contacts: () => listContacts(cfg, { pageSize: 1 }),
    contact: (resourceName) => getContact(cfg, { resourceName })
  }
}

const items = (result: ReadResult, field: string, maximum: number): unknown[] => {
  const values = result.structuredContent?.[field]
  if (result.isError || !Array.isArray(values) || values.length > maximum) throw new Error('Invalid read result')
  return values
}

const count = (result: ReadResult, field: string, maximum: number): number => items(result, field, maximum).length

/**
 * The one listed contact's resource name and etag, which the probe reads the
 * contact by. Anything else is an invalid read result.
 */
const listedContact = (first: unknown): { resourceName: string; etag: string } => {
  const { resourceName, etag } = (typeof first === 'object' && first !== null ? first : {}) as Record<string, unknown>
  if (typeof resourceName !== 'string' || !resourceName.startsWith('people/') || typeof etag !== 'string' || !etag)
    throw new Error('Invalid read result')
  return { resourceName, etag }
}

/**
 * Trusted environment and probe factory are injectable for offline verification.
 * No environment, token file or provider is accessed at module import time.
 * Call in a dedicated process: the ordinary auth cache is reset on entry/exit.
 */
export const runReadOnlyIntegration = async (
  env: NodeJS.ProcessEnv,
  createProbe: (cfg: Config) => ReadOnlyProbe = createReadOnlyProbe
): Promise<IntegrationOutcome> => {
  if (env.INTEGRATION !== '1') return { ok: false, reason: 'disabled' }
  let reason: 'configuration' | 'credentials' | 'provider' = 'configuration'
  try {
    const email = env.MCP_GSUITE_INTEGRATION_EXPECTED_EMAIL?.trim()
    const tokenPath = env.MCP_GSUITE_INTEGRATION_TOKEN_PATH
    const clientId = env.MCP_GSUITE_CLIENT_ID?.trim()
    const clientSecret = env.MCP_GSUITE_CLIENT_SECRET?.trim()
    if (
      !email ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !tokenPath ||
      !path.isAbsolute(tokenPath) ||
      path.basename(tokenPath) !== 'integration-oauth-tokens.json' ||
      !clientId ||
      !clientSecret ||
      (env.MCP_GSUITE_TOKEN_PATH?.trim() && path.resolve(env.MCP_GSUITE_TOKEN_PATH.trim()) === tokenPath)
    )
      return { ok: false, reason }
    reason = 'credentials'
    const file = fs.lstatSync(tokenPath)
    if (
      !file.isFile() ||
      file.nlink !== 1 ||
      (file.mode & 0o777) !== 0o600 ||
      file.size > 64 * 1024 ||
      fs.realpathSync(tokenPath) !== tokenPath
    )
      return { ok: false, reason }

    const credentials: unknown = JSON.parse(fs.readFileSync(tokenPath, 'utf8'))
    if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) return { ok: false, reason }
    const tokens = credentials as Record<string, unknown>
    const tokenValues = [tokens.access_token, tokens.refresh_token].filter((value) => value !== undefined)
    if (
      tokenValues.length === 0 ||
      tokenValues.some((value) => typeof value !== 'string' || value.trim().length === 0)
    ) {
      return { ok: false, reason }
    }

    // Deliberately avoid loadConfig(): its dotenv hydration and ordinary token
    // defaults are inappropriate for this independently designated account.
    const cfg: Config = {
      accessLevel: 'read',
      auth: {
        clientId,
        clientSecret,
        tokenStorePath: tokenPath,
        redirectUri: 'http://localhost:3334/auth/callback',
        scopes: [...GSUITE_DEFAULT_SCOPES],
        authServerPort: 3334,
        authServerUrl: 'http://localhost:3334'
      },
      defaultSearchResults: 5,
      auditLogMode: 'off',
      auditLogPath: '',
      auditLogMaxBytes: 0,
      auditLogKeep: 0,
      downloadPath: path.dirname(tokenPath),
      saveRoots: [],
      inlineAttachmentMaxBytes: 256 * 1024,
      protectedFile: null
    }
    resetAuthClient()
    const probe = createProbe(cfg)
    reason = 'provider'
    const actualEmail = await probe.profile()
    if (typeof actualEmail !== 'string' || actualEmail.toLowerCase() !== email.toLowerCase()) {
      return { ok: false, reason: 'identity' }
    }
    // One page per API, sequentially; fail before any subsequent read on error.
    // Gmail label listing has no page-size option; reject excessive results.
    const labels = count(await probe.labels(), 'labels', 10_000)
    const calendarEvents = count(await probe.calendar(), 'events', 5)
    const driveFiles = count(await probe.drive(), 'files', 5)
    // The contact date update trusts that a contact read alone carries the
    // same etag as the list returned: list one contact, read it with the same
    // fields and source, and compare the two.
    const listed = items(await probe.contacts(), 'contacts', 1)
    const contacts = listed.length
    if (contacts === 1) {
      const { resourceName, etag } = listedContact(listed[0])
      const read = await probe.contact(resourceName)
      if (read.isError) throw new Error('Invalid read result')
      if (read.structuredContent?.etag !== etag) return { ok: false, reason: 'etag' }
    }
    return {
      ok: true,
      identityVerified: true,
      labels,
      calendarEvents,
      driveFiles,
      contacts,
      contactEtagChecked: contacts === 1
    }
  } catch {
    // Google errors may include request headers, tokens and mailbox content.
    return { ok: false, reason }
  } finally {
    resetAuthClient()
  }
}
