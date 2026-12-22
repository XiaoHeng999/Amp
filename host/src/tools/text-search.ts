import { lstatSync } from 'node:fs'
import { projectPath, readSource } from '../conversations/project.js'
import type { ToolDispatcher } from './dispatcher.js'
import { nativeTools } from './selection.js'
import { checkDirectory, walkFiles } from './directory.js'

type Match = { path: string; line: number; text: string; clipped: boolean }
type Stop = 'file_limit' | 'result_limit' | 'byte_limit' | null

function excerpt(line: string, index: number, length: number) {
  // Keep the complete literal and up to 48 Unicode code points on either side.
  const left = Array.from(line.slice(0, index)).slice(-48).join('')
  const right = Array.from(line.slice(index + length)).slice(0, 48).join('')
  const text = left + line.slice(index, index + length) + right
  return { text, clipped: text.length < line.length }
}

export async function searchText(workspace: string, path: string, query: string, offset: number, limit: number,
  check: () => void, signal?: AbortSignal) {
  const items: Match[] = []
  let scanned = 0
  let skipped = 0
  let seen = 0
  let bytes = 0
  function page(reason: Stop) {
    const nextOffset = reason === 'result_limit' || reason === 'byte_limit' ? offset + items.length : null
    return { items, scanned, skipped, truncated: reason !== null, reason, nextOffset }
  }
  const file=lstatSync(projectPath(workspace,path),{throwIfNoEntry:false})?.isFile()
  const entries=file?[{path}]:walkFiles(workspace,path,signal)
  for await (const entry of entries) {
    check()
    if (scanned + skipped >= 128) return page('file_limit')
    let source
    try {
      source = await readSource(workspace, entry.path, 'inspect')
    } catch (error) {
      if (error instanceof Error && (error.message === 'INVALID_SOURCE' ||
        ('code' in error && error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA'))) {
        skipped++
        continue
      }
      throw new Error('INVALID_TARGET')
    }
    scanned++
    const lines = source.text.split(/\r\n|\r|\n/)
    for (const [i,line] of lines.entries()) {
      const index = line.indexOf(query)
      if (index < 0 || seen++ < offset) continue
      if (items.length === limit) return page('result_limit')
      const item = { path: entry.path, line: i + 1, ...excerpt(line, index, query.length) }
      // Reserve room for JSON metadata, including the continuation offset.
      bytes += Buffer.byteLength(JSON.stringify(item)) + 1
      if (bytes > 16384 - 256) return page('byte_limit')
      items.push(item)
    }
  }
  return page(null)
}

export function registerTextSearch(dispatcher: ToolDispatcher) {
  const { workspace, runId } = dispatcher.context
  return dispatcher.register({
    ...nativeTools.search_text, environment: 'local',
    description: 'Find a case-sensitive single-line literal in an authorized workspace-relative file or directory. Prefer a specific file when known. Returns one snippet per matching line (1-based). Use nextOffset as offset for more. Narrow the directory on file_limit (128 files). Skips binary, non-UTF-8 and >512 KiB files.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['path','query'],
      properties: {
        path: { type: 'string', minLength: 1, maxLength: 400 },
        query: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[^\\r\\n\\x00]+$' },
        offset: { type: 'integer', minimum: 0, maximum: 4194304 },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
    },
    async execute({path,query,offset=0,limit=20}, signal) {
      if (typeof path !== 'string' || typeof query !== 'string' || typeof offset !== 'number' || typeof limit !== 'number') {
        throw new Error('INVALID_TOOL_ARGUMENT')
      }
      const check = () => checkDirectory(dispatcher, path, signal)
      check()
      const result = await searchText(workspace,path,query,offset,limit,check,signal)
      check()
      return { content: JSON.stringify(result), details: { runId, path } }
    },
  })
}
