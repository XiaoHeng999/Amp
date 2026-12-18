import {runProcess} from '../process.js'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, constants } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'


export type BlenderProbe = { available: true; version: string } | { available: false; reason: string }

export async function probeBlender(executable: string, signal?:AbortSignal): Promise<BlenderProbe> {
  const result = await runProcess(executable, ['--version'], { signal, timeout: 10_000 })
  if (result.error && 'code' in result.error && result.error.code === 'ENOENT') return { available: false, reason: 'not_found' }
  if (result.error || result.status !== 0) return { available: false, reason: result.error?.message ?? `exit_${result.status}` }
  return parseBlenderVersion(result.stdout)
}

export function parseBlenderVersion(stdout: string): BlenderProbe {
  const version = /^Blender (\d+\.\d+\.\d+)/m.exec(stdout)?.[1]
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

export async function setSceneMaterial(executable: string, scene: SceneCopy, objectName: string, materialName: string, approved: boolean, rgb: [number, number, number] = [0.5, 0.5, 0.5], signal?:AbortSignal): Promise<void> {
  if (!approved) throw new Error('MATERIAL_ACTION_NOT_APPROVED')
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(objectName) || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(materialName)) throw new Error('INVALID_MATERIAL_ACTION')
  if (rgb.some(value => !Number.isFinite(value) || value < 0 || value > 1)) throw new Error('INVALID_MATERIAL_COLOR')
  const script = `import bpy; obj=bpy.data.objects.get(${JSON.stringify(objectName)}); assert obj and obj.data; mat=bpy.data.materials.get(${JSON.stringify(materialName)}) or bpy.data.materials.new(${JSON.stringify(materialName)}); mat.diffuse_color=(${rgb.join(',')},1); mat.node_tree or setattr(mat,'use_nodes',True); next(n for n in mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED').inputs['Base Color'].default_value=(${rgb.join(',')},1); obj.data.materials.clear(); obj.data.materials.append(mat); bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(scene.path)})`
  const result = await runProcess(executable, ['-b', scene.path, '--python-exit-code', '1', '--python-expr', script], { signal, timeout: 30_000 })
  if (result.error || result.status !== 0) throw new Error(`BLENDER_MATERIAL_FAILED:${result.error?.message ?? result.stderr ?? result.status}`)
}

export async function renderScenePreview(executable: string, sceneBytes: Buffer, signal?:AbortSignal): Promise<Buffer> {
  const dir = mkdtempSync(join(tmpdir(), 'amp-render-'))
  try {
    const scene = join(dir, 'scene.blend')
    writeFileSync(scene, sceneBytes)
    const result=await runProcess(executable, ['-b', scene, '-o', join(dir, 'render'), '-F', 'PNG', '-f', '1'], { signal, timeout: 60_000 })
    if(result.error || result.status!==0) throw new Error('BLENDER_RENDER_FAILED:'+(result.error?.message??result.stderr))
    return readFileSync(join(dir, 'render0001.png'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
