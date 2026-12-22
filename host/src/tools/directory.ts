import { lstatSync } from 'node:fs'
import { opendir } from 'node:fs/promises'
import { join } from 'node:path'
import { workScope } from '../conversations/plans.js'
import { projectPath, validPath } from '../conversations/project.js'
import { nativeTools } from './selection.js'
import type { ToolDispatcher } from './dispatcher.js'

type Item = { path: string; directory: boolean }

// Sort before paging, independently of Desktop's 500-entry preview.
async function children(workspace: string, path: string, budget: { remaining: number }, signal?: AbortSignal) {
  const items: Item[] = []
  try {
    const dir = projectPath(workspace, path)
    const before = lstatSync(dir)
    if (!before.isDirectory()) throw new Error('INVALID_TARGET')
    for await (const entry of await opendir(dir)) {
      if (signal?.aborted) throw new Error('RUN_NOT_ACTIVE')
      if (--budget.remaining < 0) throw new Error('DIRECTORY_SCAN_LIMIT')
      const child = path + '/' + entry.name
      if (!validPath(child) || (!entry.isFile() && !entry.isDirectory())) continue
      const stat = lstatSync(join(dir, entry.name))
      if (stat.isDirectory() || (stat.isFile() && stat.nlink === 1)) {
        items.push({ path: child, directory: stat.isDirectory() })
      }
    }
    const after = lstatSync(projectPath(workspace, path))
    if (before.dev !== after.dev || before.ino !== after.ino) throw new Error('INVALID_TARGET')
  } catch (error) {
    if (error instanceof Error && ['RUN_NOT_ACTIVE', 'DIRECTORY_SCAN_LIMIT'].includes(error.message)) throw error
    throw new Error('INVALID_TARGET')
  }
  return items.sort((a,b) => Number(b.directory) - Number(a.directory) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

export async function* walkFiles(workspace: string, path: string, signal?: AbortSignal) {
  const stack = [{ path, directory: true }]
  const budget = { remaining: 10000 }
  while (stack.length) {
    const item = stack.pop()
    if (!item) break
    if (item.directory) {
      const entries = await children(workspace, item.path, budget, signal)
      stack.push(...entries.reverse())
    } else yield item
  }
}

async function search(workspace: string, path: string, query: string, count: number, signal?: AbortSignal) {
  const matches: Item[] = []
  for await (const item of walkFiles(workspace, path, signal)) {
    if (item.path.slice(item.path.lastIndexOf('/') + 1).includes(query)) matches.push(item)
    if (matches.length === count) break
  }
  return matches
}

export function checkDirectory(dispatcher: ToolDispatcher, path: string, signal?: AbortSignal) {
  dispatcher.assertActive(signal)
  const { db, taskId, currentPermissions } = dispatcher.context
  if (!currentPermissions().has(nativeTools.list_directory.permission)) throw new Error('TOOL_FORBIDDEN')
  if (!validPath(path) || !workScope(db, taskId)?.readRoots.some(root => path === root || path.startsWith(root + '/'))) {
    throw new Error('OUTSIDE_PLAN')
  }
}

export function registerDirectory(dispatcher: ToolDispatcher, name: 'list_directory' | 'search_files') {
  const recursive = name === 'search_files'
  const { workspace, runId } = dispatcher.context
  const { id, permission } = nativeTools[name]
  return dispatcher.register({
    id, permission, environment: 'local',
    description: recursive
      ? 'Recursively find files by case-sensitive literal filename substring (no glob) in an authorized workspace-relative directory. Pass nextOffset as offset for more. Default limit 30.'
      : 'List immediate children of an authorized workspace-relative directory. Pass nextOffset as offset for more. Default limit 30.',
    parameters: {
      type: 'object', additionalProperties: false, required: recursive ? ['path', 'query'] : ['path'],
      properties: {
        ...(recursive ? { query: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[^/]+$' } } : {}),
        path: { type: 'string', minLength: 1, maxLength: 400 },
        offset: { type: 'integer', minimum: 0, maximum: 10000 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
    async execute({ path, query, offset = 0, limit = 30 }, signal) {
      if (typeof path !== 'string' || typeof offset !== 'number' || typeof limit !== 'number') throw new Error('INVALID_TOOL_ARGUMENT')
      checkDirectory(dispatcher, path, signal)
      const all = recursive
        ? await search(workspace, path, String(query), offset + limit + 1, signal)
        : await children(workspace, path, { remaining: 10000 }, signal)
      checkDirectory(dispatcher, path, signal)
      const items = all.slice(offset, offset + limit)
      const truncated = all.length > offset + limit
      const nextOffset = truncated ? offset + limit : null
      return { content: JSON.stringify({ items, truncated, nextOffset }), details: { runId, path } }
    },
  })
}
