import { createHash } from 'node:crypto'
import { lstat, mkdtemp, readFile, rm, writeFile, link } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { verifyMaterialCandidate } from './material-verification.js'
import { runProcess } from '../process.js'

export interface MaterialEdit {
  source: string
  destination: string
  object: string
  slot: number
  rgb: readonly [number, number, number]
  space: 'linear' | 'srgb'
}

function normalize(input: MaterialEdit) {
  if (typeof input.object !== 'string' || !input.object.trim() || input.object.includes('\0') ||
      !Number.isSafeInteger(input.slot) || input.slot < 0 ||
      !['linear', 'srgb'].includes(input.space) || !Array.isArray(input.rgb) ||
      input.rgb.length !== 3 || [...input.rgb].some(c => !Number.isFinite(c) || c < 0 || c > 1)) {
    throw new Error('INVALID_MATERIAL_EDIT')
  }
  const source = resolve(input.source)
  const destination = resolve(input.destination)
  if (source === destination || !source.endsWith('.blend') || !destination.endsWith('.blend') ||
      dirname(source) !== dirname(destination)) throw new Error('INVALID_SCENE_PATH')
  const linear = input.rgb.map(c => input.space === 'linear' ? c :
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return { source, destination, object: input.object, slot: input.slot, linear }
}

export function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function snapshot(path: string) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 64 * 1024 * 1024) throw new Error('INVALID_SOURCE')
  return readFile(path)
}

// The trusted caller retains this fingerprint with the user's approval, never in model arguments.
export async function planMaterialEdit(input: MaterialEdit) {
  const action = normalize(input)
  const sourceDigest = sha256(await snapshot(action.source))
  return { ...action, sourceDigest, fingerprint: sha256(JSON.stringify({ ...action, sourceDigest })) }
}

const edit = `
import bpy, sys, json
from pathlib import Path
q = json.loads(Path("request.json").read_text(encoding="utf8"))
def reject(code):
    Path("rejection").write_text(code, encoding="ascii")
    raise ValueError(code)
matches = [o for o in bpy.context.scene.objects if o.name_full == q["object"]]
if len(matches) != 1:
    reject("TARGET_NOT_FOUND")
o = matches[0]
if o.type != "MESH" or o.library or o.override_library or o.data.library or o.instance_type != "NONE":
    reject("UNSUPPORTED_OBJECT")
i = q["slot"]
if i >= len(o.material_slots):
    reject("SLOT_NOT_FOUND")
slot = o.material_slots[i]
old = slot.material
if not old or old.library or old.override_library or not old.use_nodes or old.animation_data or old.node_tree.animation_data:
    reject("UNSUPPORTED_MATERIAL")
outputs = [n for n in old.node_tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output]
if len(outputs) != 1 or len(outputs[0].inputs["Surface"].links) != 1:
    reject("UNSUPPORTED_SHADER")
shader = outputs[0].inputs["Surface"].links[0].from_node
if shader.type != "BSDF_PRINCIPLED" or shader.mute:
    reject("UNSUPPORTED_SHADER")
base = shader.inputs["Base Color"]
if base.is_linked:
    reject("DRIVEN_BASE_COLOR")
def same(values):
    return all(abs(a-b) < 1e-6 for a,b in zip(values, q["linear"]))
if same(base.default_value) and same(old.diffuse_color):
    Path("unchanged").touch()
else:
    # Object-level binding isolates even meshes shared across scenes, without copying geometry.
    mat = old.copy()
    mat.diffuse_color = (*q["linear"], old.diffuse_color[3])
    mat.node_tree.nodes[shader.name].inputs["Base Color"].default_value = (*q["linear"], base.default_value[3])
    slot.link = "OBJECT"
    slot.material = mat
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(Path("candidate.blend").resolve()), relative_remap=False)
`

async function exists(path: string) {
  try { await lstat(path); return true }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}

export async function createMaterialCandidate(binary: string, input: MaterialEdit,
  approvedFingerprint: string, signal?: AbortSignal) {
  const action = normalize(input)
  const source = await snapshot(action.source)
  const sourceDigest = sha256(source)
  if (!approvedFingerprint || sha256(JSON.stringify({ ...action, sourceDigest })) !== approvedFingerprint) {
    throw new Error('STALE_OR_UNAPPROVED_EDIT')
  }
  if (await exists(action.destination)) throw new Error('DESTINATION_EXISTS')
  signal?.throwIfAborted()
  const cwd = await mkdtemp(resolve(dirname(action.source), '.amp-material-'))
  try {
    await writeFile(resolve(cwd, 'request.json'), JSON.stringify(action))
    await writeFile(resolve(cwd, 'source.blend'), source)
    const run = await runProcess(binary, ['-b', '--factory-startup', '--disable-autoexec',
      resolve(cwd,'source.blend'), '--python-exit-code','1','--python-expr',edit],
      { cwd, signal, timeout:30000 })
    if (run.error) throw run.error
    if (run.status !== 0) {
      const rejection = resolve(cwd,'rejection')
      throw new Error(await exists(rejection) ? await readFile(rejection,'ascii') : 'BLENDER_EDIT_FAILED')
    }
    const unchanged = await exists(resolve(cwd,'unchanged'))
    const candidate = resolve(cwd, unchanged ? 'source.blend' : 'candidate.blend')
    const artifactDigest = sha256(await snapshot(candidate))
    await verifyMaterialCandidate(binary, { source:resolve(cwd,'source.blend'), candidate,
      object:action.object, slot:action.slot, linear:action.linear }, signal)
    if (sha256(await snapshot(candidate)) !== artifactDigest) throw new Error('CANDIDATE_CHANGED')
    if (sha256(await snapshot(action.source)) !== sourceDigest) throw new Error('SCENE_CHANGED')
    signal?.throwIfAborted()
    // Atomic create-only publication. A concurrent writer can never be replaced.
    await link(candidate, action.destination)
    return { sourceDigest, artifactDigest, unchanged, path:action.destination }
  } finally { await rm(cwd,{recursive:true,force:true}) }
}
