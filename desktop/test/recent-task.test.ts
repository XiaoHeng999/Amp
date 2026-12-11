import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readRecentTaskId, saveRecentTaskId } from '../shared/recent-task'

test('02.15 recent task ID survives store recreation', () => {
  const data = new Map<string, string>()
  const storage = { getItem: (key: string): string | null => data.get(key) ?? null, setItem: (key: string, value: string): void => { data.set(key, value) } }
  const id = '11111111-1111-4111-8111-111111111111'
  saveRecentTaskId(storage, id)
  assert.equal(readRecentTaskId({ ...storage }), id)
  assert.throws(() => saveRecentTaskId(storage, '../invalid'))
}).catch((error: unknown) => { throw error })
