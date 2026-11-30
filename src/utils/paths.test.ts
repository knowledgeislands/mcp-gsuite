import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assertOutputPathWithinDownloadRoot,
  assertRealPathWithinRoot,
  assertSaveDirectoryWithinRoot,
  resolveSaveTarget,
  resolveWithinRoot
} from './paths.js'

describe('paths containment helpers (mcp-gsuite)', () => {
  const tmpRoot = path.join(os.tmpdir(), 'mcp-gsuite-paths-tests', `run-${process.pid}-${Date.now()}`)
  const root = path.join(tmpRoot, 'root')

  beforeEach(async () => {
    await fs.mkdir(root, { recursive: true })
  })

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  describe('resolveWithinRoot', () => {
    it('resolves a relative path inside the root', () => {
      expect(resolveWithinRoot(root, 'sub/file.txt')).toBe(path.join(root, 'sub', 'file.txt'))
    })

    it('strips leading slashes and backslashes before resolving (still inside root)', () => {
      expect(resolveWithinRoot(root, '/abs/file.txt')).toBe(path.join(root, 'abs', 'file.txt'))
      expect(resolveWithinRoot(root, 'win\\file.txt')).toBe(path.join(root, 'win', 'file.txt'))
    })

    it('returns the root itself when the relative path is empty', () => {
      expect(resolveWithinRoot(root, '')).toBe(root)
    })

    it('throws when a "../" sequence escapes the root', () => {
      expect(() => resolveWithinRoot(root, '../../etc/passwd')).toThrow(/Path escapes root/)
    })

    it('handles a root that already ends with a path separator', () => {
      expect(resolveWithinRoot(`${root}${path.sep}`, 'sub/file.txt')).toBe(path.join(root, 'sub', 'file.txt'))
    })
  })

  describe('assertRealPathWithinRoot', () => {
    it('accepts a not-yet-created path whose ancestor lives in the root', async () => {
      await expect(assertRealPathWithinRoot(root, path.join(root, 'new', 'file.txt'))).resolves.toBeUndefined()
    })

    it('throws when a symlink redirects the target outside the root', async () => {
      const outside = path.join(tmpRoot, 'outside')
      await fs.mkdir(outside, { recursive: true })
      const link = path.join(root, 'escape')
      await fs.symlink(outside, link)
      await expect(assertRealPathWithinRoot(root, path.join(link, 'file.txt'))).rejects.toThrow(/Path escapes root/)
    })
  })

  describe('assertOutputPathWithinDownloadRoot', () => {
    it('returns the resolved path for an in-root relative target', async () => {
      const resolved = await assertOutputPathWithinDownloadRoot(root, 'out.eml')
      expect(resolved).toBe(path.join(root, 'out.eml'))
    })

    it('throws on an absolute target outside the root', async () => {
      await expect(assertOutputPathWithinDownloadRoot(root, path.join(tmpRoot, 'elsewhere.eml'))).rejects.toThrow(
        /escapes download root/
      )
    })

    it('handles a download root that already ends with a path separator', async () => {
      const resolved = await assertOutputPathWithinDownloadRoot(`${root}${path.sep}`, 'out.eml')
      expect(resolved).toBe(path.join(root, 'out.eml'))
    })
  })
})

describe('resolveSaveTarget / assertSaveDirectoryWithinRoot (MCP_GSUITE_SAVE_ROOTS)', () => {
  let tmp: string
  let first: string
  let second: string
  let outside: string

  beforeEach(async () => {
    // realpath so expectations hold where the tmp dir is itself a symlink (macOS /var → /private/var).
    tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-gsuite-save-roots-')))
    first = path.join(tmp, 'scratch')
    second = path.join(tmp, 'sources')
    outside = path.join(tmp, 'outside')
    await Promise.all([first, second, outside].map((d) => fs.mkdir(d)))
  })

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true })
  })

  it('refuses every save when no roots are configured', async () => {
    await expect(resolveSaveTarget([], 'a.pdf')).rejects.toThrow(/no save roots are configured.*MCP_GSUITE_SAVE_ROOTS/)
  })

  it('defaults a relative outputPath to the first root', async () => {
    expect(await resolveSaveTarget([first, second], 'a.pdf')).toEqual({
      root: first,
      realRoot: first,
      directory: first,
      file: path.join(first, 'a.pdf')
    })
  })

  it('accepts an absolute outputPath inside any root and reports that root', async () => {
    const target = await resolveSaveTarget([first, second], path.join(second, 'new', 'a.pdf'))
    expect(target).toMatchObject({ root: second, directory: path.join(second, 'new') })
  })

  it('resolves an absolute directory inside a later root, with outputPath relative to it', async () => {
    const dir = path.join(second, 'family', 'inbox')
    const target = await resolveSaveTarget([first, second], 'a.pdf', dir)
    expect(target).toMatchObject({ root: second, directory: dir, file: path.join(dir, 'a.pdf') })
  })

  it('resolves a relative directory against the first root, and a nested outputPath inside it', async () => {
    const target = await resolveSaveTarget([first, second], 'sub/a.pdf', 'run-1')
    expect(target).toMatchObject({ root: first, directory: path.join(first, 'run-1', 'sub') })
  })

  it('accepts an absolute outputPath that stays inside the given directory', async () => {
    const dir = path.join(first, 'run-1')
    const target = await resolveSaveTarget([first], path.join(dir, 'a.pdf'), dir)
    expect(target.file).toBe(path.join(dir, 'a.pdf'))
  })

  it('refuses an outputPath or directory outside every root', async () => {
    await expect(resolveSaveTarget([first, second], path.join(outside, 'a.pdf'))).rejects.toThrow(
      /resolves outside the configured save roots/
    )
    await expect(resolveSaveTarget([first, second], 'a.pdf', outside)).rejects.toThrow(
      /resolves outside the configured save roots/
    )
    await expect(resolveSaveTarget([first], 'a.pdf', `${first}-sibling`)).rejects.toThrow(/outside/)
  })

  it('refuses ".." segments in outputPath and directory, even when they would land inside a root', async () => {
    await expect(resolveSaveTarget([first], '../outside/a.pdf')).rejects.toThrow(/outputPath must not contain ".."/)
    await expect(resolveSaveTarget([first], 'sub/../a.pdf')).rejects.toThrow(/outputPath must not contain ".."/)
    await expect(resolveSaveTarget([first], 'sub\\..\\a.pdf')).rejects.toThrow(/outputPath must not contain ".."/)
    await expect(resolveSaveTarget([first], 'a.pdf', `${first}/x/../..`)).rejects.toThrow(
      /directory must not contain ".."/
    )
  })

  it('refuses an outputPath that leaves the given directory, even for another place in the root', async () => {
    const dir = path.join(first, 'run-1')
    await expect(resolveSaveTarget([first], path.join(first, 'a.pdf'), dir)).rejects.toThrow(
      /must stay inside directory/
    )
  })

  it('refuses an outputPath that names the directory itself rather than a file in it', async () => {
    await expect(resolveSaveTarget([first], '.', first)).rejects.toThrow(/must name a file/)
    await expect(resolveSaveTarget([first], first)).rejects.toThrow(/must name a file/)
  })

  it('refuses a symlink escape through the directory', async () => {
    await fs.symlink(outside, path.join(first, 'link'))
    await expect(resolveSaveTarget([first], 'a.pdf', path.join(first, 'link'))).rejects.toThrow(
      /resolves outside the configured save roots/
    )
    await expect(resolveSaveTarget([first], 'a.pdf', path.join(first, 'link', 'deeper'))).rejects.toThrow(/outside/)
  })

  it('refuses a symlink escape through outputPath, with and without a directory', async () => {
    await fs.symlink(outside, path.join(first, 'link'))
    await expect(resolveSaveTarget([first], 'link/a.pdf')).rejects.toThrow(/resolves outside the configured save roots/)
    await expect(resolveSaveTarget([first], 'link/a.pdf', first)).rejects.toThrow(/must stay inside directory/)
  })

  it('refuses a directory reached through a symlink from outside into a root', async () => {
    const door = path.join(outside, 'door')
    await fs.symlink(first, door)
    await expect(resolveSaveTarget([first], 'a.pdf', door)).rejects.toThrow(/outside/)
  })

  it('accepts a root configured through a symlink, by its link or its real path', async () => {
    const alias = path.join(tmp, 'alias')
    await fs.symlink(first, alias)
    expect(await resolveSaveTarget([alias], 'a.pdf')).toMatchObject({ root: alias, realRoot: first })
    expect(await resolveSaveTarget([alias], 'a.pdf', path.join(first, 'x'))).toMatchObject({
      root: alias,
      directory: path.join(first, 'x')
    })
    expect(await resolveSaveTarget([alias], path.join(first, 'b.pdf'))).toMatchObject({ root: alias, realRoot: first })
  })

  it('never creates a missing root: a save into it is refused, while other roots still work', async () => {
    const missing = path.join(tmp, 'missing')
    await expect(resolveSaveTarget([missing], 'a.pdf')).rejects.toThrow(/save root ".*missing" does not exist/)
    await expect(resolveSaveTarget([missing, first], path.join(first, 'a.pdf'))).resolves.toMatchObject({
      root: first
    })
    await expect(fs.access(missing)).rejects.toThrow()
  })

  it('handles a root that ends with a path separator (the filesystem root)', async () => {
    const target = await resolveSaveTarget([path.parse(tmp).root], path.join(first, 'a.pdf'))
    expect(target.root).toBe(path.parse(tmp).root)
  })

  it('assertSaveDirectoryWithinRoot returns the real directory, and refuses one that left the root', async () => {
    const target = await resolveSaveTarget([first], 'sub/a.pdf')
    await fs.mkdir(target.directory)
    expect(await assertSaveDirectoryWithinRoot(target)).toBe(path.join(first, 'sub'))

    // Simulate a directory swapped for a symlink out of the root between check and mkdir.
    await fs.rm(target.directory, { recursive: true })
    await fs.symlink(outside, target.directory)
    await expect(assertSaveDirectoryWithinRoot(target)).rejects.toThrow(/left the save root/)
  })
})
