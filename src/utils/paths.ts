/**
 * Path-containment helpers for tools that accept caller-provided filesystem
 * write targets (e.g. `outputPath` on `attachment_save` and `message_raw`).
 *
 * Same two-layer pattern as mcp-kb-fs / mcp-claude-housekeeping:
 *   - `resolveWithinRoot` is a fast lexical guard (handles "..", absolute-style
 *     inputs, separator quirks).
 *   - `assertRealPathWithinRoot` resolves symlinks and verifies the target —
 *     or its nearest existing ancestor for not-yet-created files — really lives
 *     inside the configured root.
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'

export const resolveWithinRoot = (root: string, relativePath: string): string => {
  const cleaned = relativePath.replace(/\\/g, '/').replace(/^\/+/, '')
  const resolved = path.resolve(root, cleaned)
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep
  if (resolved !== root && !resolved.startsWith(rootWithSep)) {
    throw new Error(`Path escapes root: "${relativePath}"`)
  }
  return resolved
}

export const assertRealPathWithinRoot = async (root: string, absPath: string): Promise<void> => {
  const realRoot = await fs.realpath(root)
  let probe = absPath
  while (probe !== path.dirname(probe)) {
    try {
      await fs.access(probe)
      break
    } catch {
      probe = path.dirname(probe)
    }
  }
  const realProbe = await fs.realpath(probe)
  const realRootWithSep = realRoot + path.sep
  if (realProbe !== realRoot && !realProbe.startsWith(realRootWithSep)) {
    throw new Error(`Path escapes root: "${path.relative(root, absPath)}"`)
  }
}

/**
 * Validate a caller-provided write target against the download root.
 *
 * Absolute inputs are taken as-is and checked for containment in the root.
 * Relative inputs are resolved against the root first. In both cases the
 * resolved path (and its nearest existing ancestor, post-realpath) must live
 * inside the root.
 *
 * Throws on `..` escapes, symlink-based escapes, or absolute targets outside
 * the root. Callers must pre-create the download root so realpath() works.
 */
export const assertOutputPathWithinDownloadRoot = async (downloadRoot: string, outputPath: string): Promise<string> => {
  const resolved = path.isAbsolute(outputPath) ? path.resolve(outputPath) : path.resolve(downloadRoot, outputPath)
  const rootWithSep = downloadRoot.endsWith(path.sep) ? downloadRoot : downloadRoot + path.sep
  if (resolved !== downloadRoot && !resolved.startsWith(rootWithSep)) {
    throw new Error(
      `outputPath escapes download root: "${outputPath}" resolves to "${resolved}" (root: ${downloadRoot})`
    )
  }
  await assertRealPathWithinRoot(downloadRoot, resolved)
  return resolved
}

/** Is `candidate` the same as `root`, or beneath it? Compares resolved paths, never raw strings. */
const isWithin = (root: string, candidate: string): boolean => {
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep
  return candidate === root || candidate.startsWith(rootWithSep)
}

const realpathOrNull = async (target: string): Promise<string | null> => {
  try {
    return await fs.realpath(target)
  } catch {
    return null
  }
}

/**
 * Resolve `target` through `realpath`, walking up to the deepest ancestor that
 * exists and reattaching the not-yet-created tail, so a path that does not
 * exist yet is still checked against its real (symlink-resolved) location.
 */
const realpathOfNearestExisting = async (target: string): Promise<string> => {
  const tail: string[] = []
  let current = target
  while (current !== path.dirname(current) && (await realpathOrNull(current)) === null) {
    tail.push(path.basename(current))
    current = path.dirname(current)
  }
  return path.join(await fs.realpath(current), ...tail.reverse())
}

/** Where a save will land: the configured root, its real path, and the resolved directory and file. */
export interface SaveTarget {
  /** The configured root, as configured. */
  root: string
  /** The root's real path, after symlinks. */
  realRoot: string
  /** The directory the file is written into; it may not exist yet. */
  directory: string
  /** The file to create. */
  file: string
}

const hasParentSegment = (value: string): boolean => value.split(/[\\/]/).includes('..')

/**
 * Find the configured root that contains `candidate` both lexically and after
 * symlinks. A root is matched lexically by its configured form or its real
 * form, so `/tmp/x` and `/private/tmp/x` both match a `/tmp` root on macOS,
 * but the candidate's real path must always lie inside the root's real path.
 * A root that does not exist is never created and never matches.
 */
const containingRoot = async (
  roots: readonly string[],
  candidate: string,
  input: string
): Promise<{ root: string; realRoot: string }> => {
  const realCandidate = await realpathOfNearestExisting(candidate)
  let missing: string | undefined
  for (const root of roots) {
    const realRoot = await realpathOrNull(root)
    if (realRoot === null) {
      if (isWithin(root, candidate)) missing = root
      continue
    }
    if ((isWithin(root, candidate) || isWithin(realRoot, candidate)) && isWithin(realRoot, realCandidate)) {
      return { root, realRoot }
    }
  }
  if (missing !== undefined) {
    throw new Error(`save root "${missing}" does not exist; create it before saving into it`)
  }
  throw new Error(`"${input}" resolves outside the configured save roots (${roots.join(', ')})`)
}

/**
 * Resolve where `gsuite_email_attachment_save` may write, against the
 * configured save roots (`MCP_GSUITE_SAVE_ROOTS`).
 *
 * - No roots configured: refused, so there is no fallback directory.
 * - A `..` segment in either input: refused outright, even when it would
 *   resolve back inside a root.
 * - With `directory`: it resolves against the first root when relative, and
 *   must lie inside some root; `outputPath` resolves against it and must stay
 *   inside it.
 * - Without `directory`: a relative `outputPath` resolves against the first
 *   root, and an absolute one must lie inside some root.
 *
 * Containment is checked lexically and after symlinks (the deepest existing
 * ancestor's real path), so a symlink inside a root cannot lead out of it.
 * The file must be strictly inside its directory, never the directory itself.
 * Nothing is created here.
 */
export const resolveSaveTarget = async (
  roots: readonly string[],
  outputPath: string,
  directory?: string
): Promise<SaveTarget> => {
  const defaultRoot = roots[0]
  if (defaultRoot === undefined) {
    throw new Error(
      'no save roots are configured. Set MCP_GSUITE_SAVE_ROOTS to the directories attachments may be saved into; there is no default directory.'
    )
  }
  if (hasParentSegment(outputPath)) throw new Error(`outputPath must not contain ".." segments: "${outputPath}"`)
  if (directory !== undefined && hasParentSegment(directory)) {
    throw new Error(`directory must not contain ".." segments: "${directory}"`)
  }

  let base: string
  let file: string
  let match: { root: string; realRoot: string }
  if (directory === undefined) {
    file = path.resolve(defaultRoot, outputPath)
    match = await containingRoot(roots, file, outputPath)
    base = isWithin(match.root, file) ? match.root : match.realRoot
  } else {
    base = path.resolve(defaultRoot, directory)
    match = await containingRoot(roots, base, directory)
    file = path.resolve(base, outputPath)
    if (!isWithin(base, file) || !isWithin(match.realRoot, await realpathOfNearestExisting(file))) {
      throw new Error(`outputPath "${outputPath}" must stay inside directory "${directory}"`)
    }
  }
  if (file === base) throw new Error(`outputPath must name a file inside the directory, not the directory itself`)
  return { ...match, directory: path.dirname(file), file }
}

/**
 * Re-check a save directory after it has been created: its real path must
 * still lie inside the root's real path. Returns that real path. Closes the
 * gap between the check in {@link resolveSaveTarget} and the `mkdir`.
 */
export const assertSaveDirectoryWithinRoot = async (target: SaveTarget): Promise<string> => {
  const realDirectory = await fs.realpath(target.directory)
  if (!isWithin(target.realRoot, realDirectory)) {
    throw new Error(`save directory left the save root "${target.root}" while it was being created`)
  }
  return realDirectory
}
