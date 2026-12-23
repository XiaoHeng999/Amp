import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '../process.js'
import { sha256 } from './material-candidate.js'

const render = `
import bpy
from pathlib import Path
from mathutils import Vector
def setup(name):
    bpy.ops.wm.open_mainfile(filepath=str(Path(name+".blend").resolve()),load_ui=False,use_scripts=False)
    s = bpy.context.scene
    if not s.camera:
        points = [o.matrix_world @ Vector(p) for o in s.objects if o.type=="MESH" for p in o.bound_box]
        if not points:
            raise ValueError("NO_MESH")
        low,high = [Vector([op(p[i] for p in points) for i in range(3)]) for op in (min,max)]
        center = (high+low)/2
        span = max(1,(high-low).length)
        cam = bpy.data.cameras.new("Preview")
        cam.type = "ORTHO"
        cam.ortho_scale = span * 1.1
        cam.clip_end = span * 5
        s.camera = bpy.data.objects.new("Preview",cam)
        s.collection.objects.link(s.camera)
        s.camera.location = center + Vector((0,0,span*2))
        bpy.context.view_layer.update()
        Path("temporary").touch()
    r = s.render
    r.engine = "CYCLES"
    r.resolution_x = r.resolution_y = 256
    r.resolution_percentage = 100
    r.use_border = r.use_compositing = r.use_sequencer = r.use_multiview = False
    r.image_settings.file_format = "PNG"
    r.filepath = str(Path(name+".png").resolve())
    s.cycles.device = "CPU"
    s.cycles.use_denoising = False
    s.cycles.samples = 4
    s.cycles.seed = 42
    c = s.camera
    settings = (s.frame_current, s.view_settings.view_transform,s.view_settings.look,
                s.view_settings.exposure,s.view_settings.gamma,c.data.type,c.data.lens,
                c.data.ortho_scale,c.data.shift_x,c.data.shift_y,[list(row) for row in c.matrix_world],
                sorted((o.name,o.data.energy,list(o.data.color),[list(row) for row in o.matrix_world])
                       for o in s.objects if o.type=="LIGHT"))
    bpy.ops.render.render(write_still=True)
    return settings
if setup("before") != setup("after"):
    raise ValueError("PREVIEW_SETTINGS_CHANGED")
`

interface PreviewPair {
  source: string
  sourceDigest: string
  path: string
  artifactDigest: string
}

export async function previewMaterialCandidate(binary: string, pair: PreviewPair, signal?: AbortSignal) {
  const {source, sourceDigest, path, artifactDigest} = pair
  async function checkedBytes() {
    const [before,after] = await Promise.all([readFile(source),readFile(path)])
    if (sha256(before)!==sourceDigest || sha256(after)!==artifactDigest) throw new Error('STALE_PREVIEW')
    return {before,after}
  }
  const bytes = await checkedBytes()
  const cwd = await mkdtemp(join(tmpdir(),'amp-material-preview-'))
  try {
    await writeFile(join(cwd,'before.blend'),bytes.before)
    await writeFile(join(cwd,'after.blend'),bytes.after)
    const result = await runProcess(binary,['-b','--factory-startup','--disable-autoexec',
      '--python-exit-code','1','--python-expr',render],{cwd,signal,timeout:60000})
    if (result.error) throw result.error
    if (result.status!==0) throw new Error('MATERIAL_PREVIEW_FAILED')
    const before = await readFile(join(cwd,'before.png'))
    const after = await readFile(join(cwd,'after.png'))
    const temporaryCamera = await readFile(join(cwd,'temporary')).then(()=>true, (error:unknown)=>{
      if (error instanceof Error && 'code' in error && error.code==='ENOENT') return false
      throw error
    })
    await checkedBytes()
    signal?.throwIfAborted()
    return { before,after,sourceDigest,artifactDigest,temporaryCamera,quality:'quick' as const }
  } finally { await rm(cwd,{recursive:true,force:true}) }
}
