import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'

export class UnsafePathError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnsafePathError'
  }
}

/**
 * Resolves `relativePath` inside `baseDir`, rejecting absolute paths, NUL
 * bytes and any `..` traversal that would leave the base directory.
 * Use for every data/config file path that is not a fixed constant.
 */
export function resolveWithin(baseDir: string, relativePath: string): string {
  if (typeof relativePath !== 'string' || relativePath.trim() === '') {
    throw new UnsafePathError('Path must be a non-empty relative path')
  }
  if (relativePath.includes('\0')) throw new UnsafePathError('Path must not contain NUL bytes')
  if (isAbsolute(relativePath) || /^[a-zA-Z]:/.test(relativePath) || relativePath.startsWith('\\')) {
    throw new UnsafePathError('Path must be relative to the data directory')
  }
  const base = resolve(baseDir)
  const target = resolve(base, relativePath)
  if (!isInside(base, target)) throw new UnsafePathError('Path escapes the data directory')
  return target
}

/**
 * Like `resolveWithin`, then follows symlinks of an existing file and checks
 * that the real target is still inside the real base directory.
 */
export function resolveExistingWithin(baseDir: string, relativePath: string): string {
  const target = resolveWithin(baseDir, relativePath)
  const realBase = realpathSync(baseDir)
  const realTarget = realpathSync(target)
  if (!isInside(realBase, realTarget)) throw new UnsafePathError('Path resolves outside the data directory')
  return realTarget
}

function isInside(base: string, target: string): boolean {
  const rel = relative(base, target)
  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)
}
