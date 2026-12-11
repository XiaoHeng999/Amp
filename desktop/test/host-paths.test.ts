import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { hostEntry } from '../electron/host-paths'

test('installed Host resolves from resources independently of working directory', () => {
  const resourcesPath = path.resolve('some install/resources')
  assert.equal(hostEntry({ isPackaged: true, resourcesPath, mainDir: '/irrelevant' }), path.join(resourcesPath, 'host/dist/src/main.js'))
}).catch((error: unknown) => { throw error })

test('development Host resolves relative to compiled main entry', () => {
  const root = path.resolve('repo')
  assert.equal(hostEntry({ isPackaged: false, resourcesPath: '/irrelevant', mainDir: path.join(root, 'desktop/dist-electron/electron') }), path.join(root, 'host/dist/src/main.js'))
}).catch((error: unknown) => { throw error })
