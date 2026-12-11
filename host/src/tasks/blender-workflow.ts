import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, constants } from 'node:fs'
import { join } from 'node:path'

export type BlenderProbe = { available: true; version: string } | { available: false; reason: string }

export function probeBlender(executable: string): BlenderProbe {
  const result = spawnSync(executable, ['--version'], { encoding: 'utf8', timeout: 10_000 })
  if (result.error && 'code' in result.error && result.error.code === 'ENOENT') return { available: false, reason: 'not_found' }
  if (result.error || result.status !== 0) return { available: false, reason: result.error?.message ?? `exit_${result.status}` }
  const version = /^Blender (\d+\.\d+\.\d+)/m.exec(result.stdout ?? '')?.[1]
  return version ? { available: true, version } : { available: false, reason: 'invalid_version' }
}

export interface SceneCopy { path: string; version: number; sourceDigest: string }

export function createSceneCopy(source: string, outputDir: string, version: number): SceneCopy {
  if (!Number.isSafeInteger(version) || version < 1 || !source.endsWith('.blend')) throw new Error('INVALID_SCENE_COPY')
  const sourceDigest = createHash('sha256').update(readFileSync(source)).digest('hex')
  mkdirSync(outputDir, { recursive: true })
  const path = join(outputDir, `scene-v${version}.blend`)
  copyFileSync(source, path, constants.COPYFILE_EXCL)
  return { path, version, sourceDigest }
}
