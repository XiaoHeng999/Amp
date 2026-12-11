import { spawnSync } from 'node:child_process'

export type BlenderProbe = { available: true; version: string } | { available: false; reason: string }

export function probeBlender(executable: string): BlenderProbe {
  const result = spawnSync(executable, ['--version'], { encoding: 'utf8', timeout: 10_000 })
  if (result.error && 'code' in result.error && result.error.code === 'ENOENT') return { available: false, reason: 'not_found' }
  if (result.error || result.status !== 0) return { available: false, reason: result.error?.message ?? `exit_${result.status}` }
  const version = /^Blender (\d+\.\d+\.\d+)/m.exec(result.stdout ?? '')?.[1]
  return version ? { available: true, version } : { available: false, reason: 'invalid_version' }
}
