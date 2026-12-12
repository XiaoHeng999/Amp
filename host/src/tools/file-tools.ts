import { closeSync, constants, fsyncSync, lstatSync, openSync, readFileSync, realpathSync, writeSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export function isWithinRoot(root: string, path: string): boolean {
  const part = relative(root, path)
  return part === '' || (part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part))
}

export function resolveWorkspaceTarget(workspace: string, target: string): string {
  if (!target || isAbsolute(target) || target.split(/[\\/]/).some(part => part === '..' || part === '.' || !part)) throw new Error('INVALID_TARGET')
  const root = realpathSync(workspace)
  const path = resolve(root, target)
  if (!isWithinRoot(root, path)) throw new Error('INVALID_TARGET')
  let cursor = root
  for (const part of relative(root, path).split(sep)) {
    cursor = join(cursor, part)
    try {
      cursor = realpathSync(cursor)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue
      throw error
    }
    if (!isWithinRoot(root, cursor)) throw new Error('INVALID_TARGET')
  }
  if (path === root || dirname(path) === path) throw new Error('INVALID_TARGET')
  return cursor
}

export function readWorkspaceFile(workspace: string, target: string): Buffer {
  const path = resolveWorkspaceTarget(workspace, target)
  if (!lstatSync(path).isFile()) throw new Error('INVALID_TARGET')
  return readFileSync(path)
}

export function writeWorkspaceFile(workspace: string, target: string, bytes: Buffer, wasMissing: boolean): void {
  const path = resolveWorkspaceTarget(workspace, target)
  const flags = wasMissing
    ? constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW
    : constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW
  const fd = openSync(path, flags, 0o600)
  try {
    let offset = 0
    while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset)
    fsyncSync(fd)
  } finally { closeSync(fd) }
}

