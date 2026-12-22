import { readSource } from '../conversations/project.js'
import { walkFiles } from './directory.js'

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
  for await (const entry of walkFiles(workspace, path, signal)) {
    check()
    if (scanned + skipped >= 128) return page('file_limit')
    let source
    try {
      source = await readSource(workspace, entry.path)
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
