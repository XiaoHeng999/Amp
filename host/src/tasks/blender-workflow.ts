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

export function setSceneMaterial(executable: string, scene: SceneCopy, objectName: string, materialName: string, approved: boolean): void {
  if (!approved) throw new Error('MATERIAL_ACTION_NOT_APPROVED')
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(objectName) || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(materialName)) throw new Error('INVALID_MATERIAL_ACTION')
  const script = `import bpy; obj=bpy.data.objects.get(${JSON.stringify(objectName)}); assert obj and obj.data; mat=bpy.data.materials.get(${JSON.stringify(materialName)}) or bpy.data.materials.new(${JSON.stringify(materialName)}); obj.data.materials.clear(); obj.data.materials.append(mat); bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(scene.path)})`
  const result = spawnSync(executable, ['-b', scene.path, '--python-expr', script], { encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024 })
  if (result.error || result.status !== 0) throw new Error(`BLENDER_MATERIAL_FAILED:${result.error?.message ?? result.stderr ?? result.status}`)
}
