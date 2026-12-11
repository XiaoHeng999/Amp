import { Agent } from '@earendil-works/pi-agent-core'
import { readFileSync } from 'node:fs'

export function loadPi(): { Agent: typeof Agent; version: string } {
  const entry = import.meta.resolve('@earendil-works/pi-agent-core')
  const metadata: unknown = JSON.parse(readFileSync(new URL('../package.json', entry), 'utf8'))
  if (typeof metadata !== 'object' || metadata === null || !('version' in metadata) || typeof metadata.version !== 'string') {
    throw new Error('Invalid Pi package metadata')
  }
  return { Agent, version: metadata.version }
}
