import {link, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {dirname, join} from 'node:path'
import {runProcess} from '../process.js'
import {sha256} from './material-candidate.js'
import {cameraScript} from './spatial-camera.js'
import {alignmentScript,surfaceScript} from './spatial-surface.js'
import {transformScript} from './spatial-transform.js'
import {planSpatialEdit,spatialBytes,type SpatialEdit} from './spatial-plan.js'

const script = transformScript+surfaceScript+alignmentScript+cameraScript+`
import json, hashlib, sys
from pathlib import Path
q = json.loads(Path("plan.json").read_text(encoding="utf8"))

def protected(target):
    rows = []
    for o in sorted(bpy.context.scene.objects,key=lambda o:o.name_full):
        h = hashlib.sha256()
        if o.type=="MESH":
            for v in o.data.vertices:
                h.update(repr(tuple(v.co)).encode())
            for p in o.data.polygons:
                h.update(repr((tuple(p.vertices),p.material_index)).encode())
        rows.append([o.name_full, o.type, o.data.name_full if o.data else None,
            o.parent.name_full if o.parent else None, h.hexdigest(),
            [s.material.name_full if s.material else None for s in o.material_slots],
            None if o==target else [list(r) for r in o.matrix_world]])
    return rows

def check(o,c):
    kind = c["kind"]
    tol = q["toleranceMeters"]
    if kind=="visible":
        result = visibility(o,lookup(c["camera"]))
        require(result["state"]=="visible", "CAMERA_"+result["state"].upper())
    else:
        ref = lookup(c["reference"])
        if kind=="contact":
            result = surface_info(o,ref,tol)
            require(result["state"]=="contact","SURFACE_"+result["state"].upper())
        else:
            result = relation(o,ref)
            if kind=="offset":
                require(all(abs(x-y)<=tol for x,y in zip(result["offsetMeters"],c["meters"])), "OFFSET_MISMATCH")
            else:
                require(abs(result[kind+"Meters"]-c["meters"])<=tol,"DISTANCE_MISMATCH")
    return dict(kind=kind,**result)

def execute():
    o = lookup(q["object"])
    require(o.type=="MESH" and not o.library and not o.override_library and not o.animation_data
            and not o.constraints and not o.children and not o.modifiers and not o.data.shape_keys
            and o.instance_type=="NONE" and not o.rigid_body, "UNSUPPORTED_TARGET")
    meters_per_unit()
    if sys.argv[-1]=="edit":
        before = protected(o)
        history = []
        for index,step in enumerate(q["steps"]):
            old = o.matrix_world.translation.copy()
            if step["op"]=="place":
                place(o,lookup(step["reference"]))
            elif step["op"]=="align":
                align(o,lookup(step["reference"]),step["axes"])
            else:
                transform(o,step)
            history.append(dict(index=index,op=step["op"],
                deltaMeters=list((o.matrix_world.translation-old)*meters_per_unit())))
        require(protected(o)==before,"NON_TARGET_CHANGE")
        for c in q["checks"]:
            check(o,c)
        Path("expected.json").write_text(json.dumps(dict(before=before,history=history,
            matrix=[list(r) for r in o.matrix_world]),allow_nan=False))
        bpy.ops.wm.save_as_mainfile(filepath=str(Path("candidate.blend").resolve()),relative_remap=False)
    else:
        expected = json.loads(Path("expected.json").read_text())
        require(close_matrix(o.matrix_world,expected["matrix"]),"REOPEN_POSE_CHANGED")
        require(protected(o)==expected["before"],"NON_TARGET_CHANGE")
        checks = [check(o,c) for c in q["checks"]]
        Path("receipt.json").write_text(json.dumps(dict(history=expected["history"],checks=checks,
            worldMatrix=[list(r) for r in o.matrix_world],version=bpy.app.version_string,
            nonTargetUnchanged=True),allow_nan=False))

try:
    execute()
except ValueError as exc:
    Path("reason").write_text(str(exc),encoding="utf8")
    raise
`

export async function createSpatialCandidate(binary:string,input:SpatialEdit,approvedFingerprint:string,signal?:AbortSignal) {
  const {action,sourceDigest,fingerprint}=await planSpatialEdit(input)
  if (fingerprint!==approvedFingerprint) throw new Error('STALE_OR_UNAPPROVED_EDIT')
  signal?.throwIfAborted()
  const cwd=await mkdtemp(join(dirname(action.source),'.amp-spatial-'))
  try {
    const source=await spatialBytes(action.source)
    if (sha256(source)!==sourceDigest) throw new Error('SCENE_CHANGED')
    await writeFile(join(cwd,'source.blend'),source)
    await writeFile(join(cwd,'plan.json'),JSON.stringify(action))
    await writeFile(join(cwd,'execute.py'),script)
    const candidate=join(cwd,'candidate.blend')
    async function run(mode:'edit'|'verify') {
      const result=await runProcess(binary,['-b','--factory-startup','--disable-autoexec',
        mode==='edit'?join(cwd,'source.blend'):candidate,'--python-exit-code','1',
        '--python',join(cwd,'execute.py'),'--',mode],{cwd,signal,timeout:30000})
      if (result.error) throw result.error
      if (result.status!==0) {
        const reason=await readFile(join(cwd,'reason'),'utf8').catch((error:unknown)=>{
          if (error instanceof Error && 'code' in error && error.code==='ENOENT') return 'SPATIAL_'+mode.toUpperCase()+'_FAILED'
          throw error
        })
        throw new Error(reason)
      }
    }
    await run('edit')
    const artifactDigest=sha256(await spatialBytes(candidate))
    await run('verify')
    const receipt:unknown=JSON.parse(await readFile(join(cwd,'receipt.json'),'utf8'))
    if (!receipt || typeof receipt!=='object' || !('nonTargetUnchanged' in receipt) ||
      receipt.nonTargetUnchanged!==true) throw new Error('INVALID_SPATIAL_RECEIPT')
    if (sha256(await spatialBytes(action.source))!==sourceDigest ||
        sha256(await spatialBytes(candidate))!==artifactDigest) throw new Error('SCENE_CHANGED')
    signal?.throwIfAborted()
    await link(candidate,action.destination)
    return {fingerprint,sourceDigest,artifactDigest,path:action.destination,receipt}
  } finally { await rm(cwd,{recursive:true,force:true}) }
}
